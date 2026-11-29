use crate::{
    achievements, game_tracking,
    model::{
        Activity, ActivityDetails, Data, Game, GoalRename, PriorityGoal, Session, Settings,
        Timestamp, PRIORITY_GOAL_LIMIT,
    },
    CommandResult,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Start {
        activity: u64,
    },
    Pause,
    Resume,
    ToggleTimer,
    Finish {
        note: String,
        #[serde(default, rename = "completedGoals")]
        completed_goals: Vec<String>,
    },
    ShortenSession {
        id: u64,
        seconds: i64,
    },
    AddActivity {
        details: ActivityDetails,
    },
    EditActivity {
        id: u64,
        details: ActivityDetails,
        #[serde(default, rename = "goalRenames", skip_serializing_if = "Vec::is_empty")]
        goal_renames: Vec<GoalRename>,
    },
    ArchiveActivity {
        id: u64,
        archived: bool,
    },
    SetPriorityGoals {
        goals: Vec<PriorityGoal>,
    },
    AddGame {
        path: String,
        #[serde(skip)]
        shortcut: Option<String>,
    },
    RemoveGame {
        path: String,
    },
    ExcludeGame {
        path: String,
        excluded: bool,
    },
    SaveSettings {
        settings: Settings,
    },
}

pub fn apply(data: &mut Data, action: Action, now: Timestamp) -> CommandResult<()> {
    match action {
        Action::Start { activity } => {
            if data.active.is_some()
                || !data
                    .activities
                    .iter()
                    .any(|item| item.id == activity && !item.archived)
            {
                return Err("Выберите занятие и завершите текущую сессию.".into());
            }
            data.active = Some(Session {
                completed_goals: Vec::new(),
                id: data.id(),
                activity,
                started: now,
                running: Some(now),
                spans: Vec::new(),
                note: String::new(),
                finished: None,
            });
        }
        Action::Pause | Action::Resume | Action::ToggleTimer => {
            let session = data.active.as_mut().ok_or("Текущая сессия отсутствует.")?;
            if matches!(action, Action::Pause)
                || matches!(action, Action::ToggleTimer) && session.running.is_some()
            {
                session.pause(now);
            } else {
                session.running.get_or_insert(now);
            }
        }
        Action::Finish {
            note,
            completed_goals,
        } => {
            if note.chars().count() > 2000 {
                return Err("Заметка слишком длинная.".into());
            }
            let active = data.active.as_ref().ok_or("Текущая сессия отсутствует.")?;
            let activity = data
                .activities
                .iter_mut()
                .find(|a| a.id == active.activity)
                .ok_or("Занятие отсутствует.")?;
            let unique: std::collections::BTreeSet<_> = completed_goals.iter().collect();
            if unique.len() != completed_goals.len()
                || completed_goals
                    .iter()
                    .any(|g| !activity.details.goals_enabled || !activity.details.goals.contains(g))
            {
                return Err("Список целей изменился. Выберите цели заново.".into());
            }
            activity
                .details
                .goals
                .retain(|g| !completed_goals.contains(g));
            data.retain_active_priorities();
            let mut session = data.active.take().ok_or("Текущая сессия отсутствует.")?;
            data.focus_reminder_hour = None;
            session.pause(now);
            session.note = note.trim().into();
            session.finished = Some(now);
            session.completed_goals = completed_goals;
            data.history.push(session);
        }
        Action::ShortenSession { id, seconds } => {
            let session = data
                .history
                .iter_mut()
                .find(|session| session.id == id && session.running.is_none())
                .ok_or("Завершённая сессия не найдена.")?;
            if !(0..=session.elapsed(now)).contains(&seconds) {
                return Err("Длительность можно только уменьшить.".into());
            }
            // Keep the earliest worked intervals, including any gaps from pauses.
            let mut remaining = seconds;
            session.spans.retain_mut(|[start, end]| {
                let kept = remaining.min(*end - *start);
                *end = *start + kept;
                remaining -= kept;
                kept > 0
            });
        }
        Action::AddActivity { details } => {
            let details = data.validate_activity(details, None)?;
            let id = data.id();
            data.activities.push(Activity {
                id,
                details,
                archived: false,
            });
        }
        Action::EditActivity {
            id,
            details,
            goal_renames,
        } => {
            let details = data.validate_activity(details, Some(id))?;
            let current = &data.activity_mut(id)?.details;
            for (index, rename) in goal_renames.iter().enumerate() {
                if !current.goals.contains(&rename.from)
                    || !details.goals.contains(&rename.to)
                    || goal_renames[..index]
                        .iter()
                        .any(|other| other.from == rename.from || other.to == rename.to)
                {
                    return Err("Список целей изменился. Откройте занятие заново.".into());
                }
            }
            for priority in data
                .priority_goals
                .iter_mut()
                .filter(|goal| goal.activity == id)
            {
                if let Some(rename) = goal_renames
                    .iter()
                    .find(|rename| rename.from == priority.goal)
                {
                    priority.goal.clone_from(&rename.to);
                } else if goal_renames.iter().any(|rename| rename.to == priority.goal) {
                    // The original goal with this name was deleted before another took its name.
                    priority.goal.clear();
                }
            }
            data.activity_mut(id)?.details = details;
            data.retain_active_priorities();
        }
        Action::ArchiveActivity { id, archived } => {
            data.activity_mut(id)?.archived = archived;
            data.retain_active_priorities();
        }
        Action::SetPriorityGoals { goals } => {
            if goals.len() > PRIORITY_GOAL_LIMIT {
                return Err("Можно выбрать до трёх ближайших целей.".into());
            }
            for (index, goal) in goals.iter().enumerate() {
                if goals[..index].contains(goal) || !Data::has_active_goal(&data.activities, goal) {
                    return Err("Список целей изменился. Проверьте выбранные цели.".into());
                }
            }
            data.priority_goals = goals;
        }
        Action::AddGame { path, shortcut } => {
            if data
                .games
                .iter()
                .any(|game| game_tracking::contains_path(game, Path::new(&path)))
            {
                return Err("Эта игра уже добавлена.".into());
            }
            let name = Path::new(&path)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            data.games.push(Game {
                path,
                name,
                source: String::new(),
                catalog_id: String::new(),
                aliases: Vec::new(),
                excluded: false,
                shortcut,
            });
        }
        Action::RemoveGame { path } => data
            .games
            .retain(|game| game.path != path || !game.catalog_id.is_empty()),
        Action::ExcludeGame { path, excluded } => {
            let game = data
                .games
                .iter_mut()
                .find(|game| game.path == path)
                .ok_or("Игра не найдена.")?;
            game.excluded = excluded;
        }
        Action::SaveSettings { settings } => {
            settings.validate()?;
            if data.settings.minutes != settings.minutes {
                data.achievement_goals
                    .insert(achievements::day_of(now), i64::from(settings.minutes) * 120);
            }
            data.settings = settings;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortening_session_recalculates_time_across_day_boundary() {
        let mut data = Data::default();
        let date = chrono::NaiveDate::from_ymd_opt(2026, 11, 15).unwrap();
        let boundary = crate::model::boundary(date, data.settings.first);
        let now = boundary + 100;
        let started = boundary - 30;
        apply(&mut data, Action::Start { activity: 1 }, started).unwrap();
        apply(&mut data, Action::Pause, boundary - 10).unwrap();
        apply(&mut data, Action::Resume, boundary + 10).unwrap();
        let id = data.active.as_ref().unwrap().id;
        let shorten =
            |data: &mut Data, seconds| apply(data, Action::ShortenSession { id, seconds }, now);
        assert!(shorten(&mut data, 10).is_err());
        apply(
            &mut data,
            Action::Finish {
                note: "Заметка".into(),
                completed_goals: Vec::new(),
            },
            now,
        )
        .unwrap();
        assert_eq!(data.status(now).seconds, 90);
        assert!(shorten(&mut data, 111).is_err());
        assert!(shorten(&mut data, -1).is_err());
        shorten(&mut data, 50).unwrap();
        assert!(shorten(&mut data, 51).is_err());
        assert_eq!(
            data.history[0].spans,
            [[started, boundary - 10], [boundary + 10, boundary + 40]]
        );
        assert_eq!(data.history[0].finished, Some(now));
        assert_eq!(data.history[0].note, "Заметка");
        assert_eq!(data.status(now).seconds, 30);
        assert_eq!(data.activity_summaries(now)[&1].seconds, 50);
        let stats = data.statistics(now);
        assert_eq!(stats.activities[&1], 50);
        assert_eq!(stats.days[&date.pred_opt().unwrap()], 20);
        assert_eq!(stats.days[&date], 30);
        shorten(&mut data, 0).unwrap();
        assert!(data.history[0].spans.is_empty());
        assert_eq!(data.status(now).seconds, 0);
    }

    #[test]
    fn goals_preserve_history_and_legacy_roundtrip() {
        let mut data: Data =
            serde_json::from_str(include_str!("../../fixtures/legacy-afterwork.json")).unwrap();
        let id = data.activities[0].id;
        let mut details = data.activities[0].details.clone();
        assert!(!details.goals_enabled);
        details.goals_enabled = true;
        details.goals = vec!["First".into(), "Second".into(), "Later".into()];
        apply(
            &mut data,
            Action::EditActivity {
                id,
                details,
                goal_renames: Vec::new(),
            },
            100,
        )
        .unwrap();
        data.active = None;
        apply(&mut data, Action::Start { activity: id }, 100).unwrap();
        assert!(apply(
            &mut data,
            Action::Finish {
                note: String::new(),
                completed_goals: vec!["Missing".into()]
            },
            110
        )
        .is_err());
        assert!(data.active.is_some());
        apply(
            &mut data,
            Action::Finish {
                note: String::new(),
                completed_goals: vec!["First".into(), "Second".into()],
            },
            120,
        )
        .unwrap();
        assert_eq!(data.activities[0].details.goals, vec!["Later"]);
        let mut details = data.activities[0].details.clone();
        details.goals.clear();
        details.goals_enabled = false;
        apply(
            &mut data,
            Action::EditActivity {
                id,
                details,
                goal_renames: Vec::new(),
            },
            130,
        )
        .unwrap();
        let dir = std::env::temp_dir().join(format!("afterwork-goals-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("data.json");
        std::fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
        let restored: Data = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            restored.history.last().unwrap().completed_goals,
            vec!["First", "Second"]
        );
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
