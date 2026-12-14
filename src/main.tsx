import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { desktop } from './desktop'
import { Dialog } from './dialog'
import {
  ArrowUpRight, BarChart3, Bell, CalendarDays, Check, ChevronRight, CircleAlert, CircleCheck, Clock3,
  Flag, Gamepad2, House, ImagePlus, Layers, LockKeyhole, Minus, Palette, Pause, Play, Plus, Settings as SettingsIcon, ShieldCheck,
  Square, Sun, Sunset, Trash2, Trophy, X,
} from 'lucide-react'
import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import '@fontsource/jetbrains-mono/500.css'
import logo from './afterwork.svg'
import './style.css'
import './theme.css'
import './home.css'
import './statistics.css'
import './activities.css'
import './priorities.css'
import './games.css'
import './achievements.css'
import { Activities, ActivityEditor, ActivityMark, ActivityPicker } from './activities'
import { Achievements, AchievementUnlock } from './achievements'
import { GameIcon, Games } from './games'
import { PriorityEditor, PriorityGoals } from './priorities'
import { Statistics } from './statistics'
import { ThemePicker, useTheme } from './theme'
import { UpdateSettings, useUpdates } from './updates'
import { canBlockGame, clock, dateOf, stopwatch, type Action, type Activity, type ActivityDetails, type Game, type GoalRename, type Settings, type Snapshot } from './types'

const pages = [
  { id: 'home', label: 'Главная', icon: House },
  { id: 'activities', label: 'Занятия', icon: Layers },
  { id: 'statistics', label: 'Статистика', icon: BarChart3 },
  { id: 'achievements', label: 'Достижения', icon: Trophy },
  { id: 'games', label: 'Игры', icon: Gamepad2 },
  { id: 'settings', label: 'Настройки', icon: SettingsIcon },
] as const
type Page = typeof pages[number]['id']
type Modal = { type: 'activity'; activity?: Activity; initialName: string; selectNew?: boolean; goalSetup?: { activityId?: number } }
  | { type: 'priorities'; activityId?: number; focusGoal?: string } | { type: 'finish' } | { type: 'remove' | 'icon'; game: Game }
const todayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

function reconcileSnapshot(previous: Snapshot | undefined, next: Snapshot) {
  if (!previous) return next
  let changed = false
  for (const key of Object.keys(next) as (keyof Snapshot)[]) {
    const before = previous[key]
    const after = next[key]
    if (Object.is(before, after)) continue
    if (after && typeof after === 'object' && JSON.stringify(before) === JSON.stringify(after)) {
      Object.assign(next, { [key]: before })
    } else changed = true
  }
  return changed ? next : previous
}

function App() {
  const [page, setPage] = useState<Page>('home')
  const content = useRef<HTMLElement>(null)
  useLayoutEffect(() => { content.current?.scrollTo(0, 0) }, [page])
  const [data, setData] = useState<Snapshot>()
  const [selection, setSelection] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const theme = useTheme(setError)
  const [modal, setModal] = useState<Modal>()
  const prioritiesTrigger = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!modal && !busy && prioritiesTrigger.current) {
      prioritiesTrigger.current.focus()
      prioritiesTrigger.current = null
    }
  }, [busy, modal])
  const [completedGoals, setCompletedGoals] = useState<string[]>([])
  const [text, setText] = useState('')
  const [newAwards, setNewAwards] = useState<string[]>([])
  const [updateConfirmation, setUpdateConfirmation] = useState<string>()
  const { status: updateStatus, refresh: refreshUpdates } = useUpdates()
  const knownAwards = useRef<Set<string> | undefined>(undefined)
  const sequence = useRef(0)
  const fetching = useRef(0)
  const pending = useRef(false)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    fetching.current = request
    try {
      const next = await desktop.snapshot({ report: page === 'statistics', games: page === 'games', achievements: page === 'achievements' })
      if (request === sequence.current) setData(previous => reconcileSnapshot(previous, next))
      return next
    } catch (cause) {
      if (request === sequence.current) setError(String(cause))
    } finally {
      if (fetching.current === request) fetching.current = 0
    }
  }, [page])

  useEffect(() => {
    void refresh()
    const update = () => { if (!document.hidden && !pending.current && !fetching.current) void refresh() }
    const interval = window.setInterval(update, page === 'home' ? 500 : 1500)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      ++sequence.current
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [page, refresh])

  useEffect(() => {
    if (!data) return
    const earned = Object.keys(data.awards)
    const previous = knownAwards.current
    knownAwards.current = new Set(earned)
    if (previous) {
      const added = earned.filter(id => !previous.has(id))
      if (added.length) setNewAwards(previous => [...new Set([...added, ...previous])])
    }
  }, [data?.awards])

  useEffect(() => {
    if (!newAwards.length) return
    const timeout = window.setTimeout(() => setNewAwards([]), 8500)
    return () => window.clearTimeout(timeout)
  }, [newAwards])

  const perform = async (job: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await job() } catch (cause) { setError(String(cause)) }
    finally { pending.current = false; setBusy(false) }
  }

  const apply = async (action: Action) => {
    await desktop.apply(action)
    return refresh()
  }
  const showModal = (value: Modal) => { setCompletedGoals([]); setText(''); setError(''); setModal(value) }
  const openPriorities = (trigger: HTMLButtonElement) => {
    prioritiesTrigger.current = trigger
    showModal({ type: 'priorities' })
  }
  const closeModal = () => {
    if (busy) return
    setModal(modal?.type === 'activity' && modal.goalSetup ? { type: 'priorities', ...modal.goalSetup } : undefined)
    setError('')
  }
  const updateGameIcon = (game: Game, reset = false) => void perform(async () => {
    const file = reset ? null : await desktop.chooseIcon()
    if (!reset && typeof file !== 'string') return
    await desktop.setGameIcon(game.path, file)
    await refresh()
    setModal(undefined)
  })
  const saveActivity = (details: ActivityDetails, goalRenames: GoalRename[]) => {
    if (modal?.type !== 'activity') return
    void perform(async () => {
      const next = await apply(modal.activity ? { type: 'editActivity', id: modal.activity.id, details, goalRenames } : { type: 'addActivity', details })
      if (modal.selectNew) setSelection(next?.activities.at(-1)?.id)
      setModal(modal.goalSetup ? {
        type: 'priorities', activityId: modal.activity?.id ?? next?.activities.at(-1)?.id, focusGoal: details.goals?.at(-1),
      } : undefined)
    })
  }
  const submitModal = (event: FormEvent) => {
    event.preventDefault()
    void perform(async () => {
      if (!modal) return
      if (modal.type === 'finish') await apply({ type: 'finish', note: text, completedGoals })
      else if (modal.type === 'remove') await apply({ type: 'removeGame', path: modal.game.path })
      setModal(undefined)
    })
  }

  const win = desktop.window()
  const activeActivity = data?.activities.find(activity => activity.id === data.active?.activity)
  const finishGoals = activeActivity?.goalsEnabled ? activeActivity.goals ?? [] : []
  const runUpdate = (command: () => Promise<void>) => void perform(async () => { await command(); await refreshUpdates() })
  const confirmUpdate = () => {
    if (updateStatus?.phase === 'ready' && updateStatus.version) setUpdateConfirmation(updateStatus.version)
  }
  return <div className="app">
    <aside className="sidebar">
      <div className="wordmark" data-tauri-drag-region><img src={logo} alt="" draggable={false} />Afterwork</div>
      <nav aria-label="Разделы">
        {pages.map(({ id, label, icon: Icon }) => <Fragment key={id}>
          {id === 'settings' && <ThemePicker {...theme} compact />}
          <button className={'nav nav-' + id} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
            <Icon size={19} /><span>{label}</span>
          </button>
        </Fragment>)}
      </nav>
      <div className="sidebar-bottom">
        {page !== 'home' && data?.active ? <button className="nav-timer" onClick={() => setPage('home')}
          title={data.active.running == null ? 'На паузе · К таймеру' : 'Сессия идёт · К таймеру'}>
          {data.active.running == null ? <Pause size={13} aria-label="На паузе" /> : <i />}
          {stopwatch(data.elapsed)}<ChevronRight size={15} aria-label="К таймеру" />
        </button> : <><span className="online" />Работает в фоне</>}
      </div>
    </aside>
    <header className="titlebar" data-tauri-drag-region>
      <div className="caption">
        <button aria-label="Свернуть" onClick={() => void win.minimize()}><Minus size={15} /></button>
        <button aria-label="Развернуть или восстановить" onClick={() => void win.toggleMaximize()}><Square size={11} /></button>
        <button className="caption-close" aria-label="Скрыть в трей" title="Скрыть в трей" onClick={() => void win.close()}><X size={16} /></button>
      </div>
    </header>
    <main ref={content}>
      {page !== 'settings' && (updateStatus?.phase === 'ready' || updateStatus?.phase === 'installing') && <div className="update-banner" role="status">
        <span>{updateStatus.error ?? (updateStatus.phase === 'ready' ? `Afterwork ${updateStatus.version} готов к установке.` : 'Запускаем установщик Afterwork…')}</span>
        {updateStatus.phase === 'ready' && <button className="button" disabled={busy || !!modal} onClick={confirmUpdate}>Перезапустить и установить</button>}
      </div>}
      {!data ? <div className="loading">{error || 'Загрузка Afterwork…'}</div> : <>
        {page === 'home' && <Home data={data} busy={busy} selection={selection} select={setSelection} run={action => void perform(async () => { await apply(action) })} add={initialName => showModal({ type: 'activity', initialName, selectNew: true })} finish={() => showModal({ type: 'finish' })} games={() => setPage('games')} managePriorities={openPriorities} />}
        {page === 'activities' && <Activities activities={data.activities} summaries={data.activitySummaries} busy={busy} managePriorities={openPriorities}
          create={() => showModal({ type: 'activity', initialName: '' })} edit={activity => showModal({ type: 'activity', activity, initialName: '' })}
          archive={activity => void perform(async () => {
            await apply({ type: 'archiveActivity', id: activity.id, archived: !activity.archived })
            if (!activity.archived && selection === activity.id) setSelection(undefined)
          })} />}
        {page === 'statistics' && <Statistics data={data} openAchievements={() => setPage('achievements')}
          shortenSession={(id, seconds) => apply({ type: 'shortenSession', id, seconds })} />}
        {page === 'achievements' && <Achievements data={data} />}
        {page === 'games' && <Games data={data} busy={busy} editIcon={game => showModal({ type: 'icon', game })} remove={game => showModal({ type: 'remove', game })} exclude={game => void perform(async () => {
          await apply({ type: 'excludeGame', path: game.path, excluded: !game.excluded })
        })} add={() => void perform(async () => {
          const path = await desktop.chooseGame()
          if (typeof path === 'string') await apply({ type: 'addGame', path })
        })} />}
        {page === 'settings' && <Preferences initial={data.settings} theme={theme} save={settings => void perform(async () => { await apply({ type: 'saveSettings', settings }) })} busy={busy} reportError={setError} updates={
          <UpdateSettings status={updateStatus} busy={busy} check={() => runUpdate(desktop.checkUpdate)} download={() => runUpdate(desktop.downloadUpdate)} confirm={confirmUpdate}
            toggle={<Toggle label="Автоматическое обновление" value={!!updateStatus?.autoUpdate} disabled={busy || !updateStatus || updateStatus.phase === 'disabled' || updateStatus.phase === 'installing'}
              change={() => runUpdate(() => desktop.setAutoUpdate(!updateStatus?.autoUpdate))} />} />
        } />}
      </>}
    </main>
    {updateConfirmation && <Dialog label="Установка обновления" close={() => setUpdateConfirmation(undefined)}>
      <div className="dialog-heading"><span className="card-icon"><ArrowUpRight size={19} /></span><h2>Установить Afterwork {updateConfirmation}?</h2></div>
      <p>Afterwork закроется на время установки и откроется снова. Настройки, статистика и текущая сессия сохранятся. Запущенный таймер учтёт время перезапуска.</p>
      <div className="dialog-actions">
        <button autoFocus className="button" onClick={() => setUpdateConfirmation(undefined)}>Позже</button>
        <button className="button primary" disabled={busy || updateStatus?.phase !== 'ready'} onClick={() => {
          setUpdateConfirmation(undefined)
          runUpdate(() => desktop.installUpdate(updateConfirmation))
        }}>Перезапустить и установить</button>
      </div>
    </Dialog>}
    {newAwards.length > 0 && <AchievementUnlock key={newAwards.join()} ids={newAwards} close={() => setNewAwards([])} open={() => { setPage('achievements'); setNewAwards([]) }} />}
    {error && data && !modal && <div role="alert" className="toast"><CircleAlert size={17} /><span>{error}</span><button aria-label="Закрыть сообщение" onClick={() => setError('')}><X size={16} /></button></div>}
    {modal && <Dialog key={modal.type} close={closeModal} className={modal.type === 'priorities' ? 'priority-dialog' : undefined}
      label={modal.type === 'activity' ? (modal.goalSetup ? 'Настройка цели' : modal.activity ? 'Редактировать занятие' : 'Новое занятие') : modal.type === 'priorities' ? 'Ближайшие цели' : modal.type === 'finish' ? 'Завершение сессии' : modal.type === 'icon' ? 'Иконка игры' : 'Удалить игру?'}>
      {modal.type === 'priorities' && data ? <PriorityEditor initial={data.priorityGoals} activities={data.activities} activityId={modal.activityId} focusGoal={modal.focusGoal}
        busy={busy} error={error} close={closeModal}
        save={goals => void perform(async () => { await apply({ type: 'setPriorityGoals', goals }); setModal(undefined) })}
        addGoal={(activity, activityId) => showModal({ type: 'activity', activity, initialName: '', goalSetup: { activityId } })} />
      : modal.type === 'activity' ? <ActivityEditor activity={modal.activity} initialName={modal.initialName} goalSetup={!!modal.goalSetup}
        error={error} busy={busy} close={closeModal} save={saveActivity} /> : modal.type === 'icon' ? <div>
        <h2>Иконка игры</h2>
        <div className="game-icon-preview"><GameIcon path={modal.game.path} status={data?.gameIcons?.[modal.game.path]} large /><div><b>{modal.game.name}</b><small>{data?.gameIcons?.[modal.game.path]?.custom ? 'Своя иконка' : 'Автоматический выбор'}</small></div></div>
        <p>Поддерживаются PNG, JPG и ICO до 8 МБ.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions game-icon-actions">
          <button className="button secondary" disabled={busy} onClick={closeModal}>Закрыть</button>
          {data?.gameIcons?.[modal.game.path]?.custom && <button className="button secondary" disabled={busy} title="Вернуть автоматическую" aria-label="Вернуть автоматическую" onClick={() => updateGameIcon(modal.game, true)}>Сбросить</button>}
          <button className="button primary" disabled={busy} onClick={() => updateGameIcon(modal.game)}><ImagePlus size={16} />Выбрать файл</button>
        </div>
      </div> : <form className="session-dialog" onSubmit={submitModal}>
        <div className="dialog-heading">
          <span className="card-icon">{modal.type === 'finish' ? <Check size={18} /> : <Trash2 size={18} />}</span>
          <div><h2>{modal.type === 'finish' ? 'Завершение сессии' : 'Удалить игру?'}</h2>
            {modal.type === 'finish' && <p>{activeActivity?.name} · {stopwatch(data?.elapsed ?? 0)}</p>}</div>
        </div>
        <div className="dialog-body">
          {modal.type === 'finish' && <>
            {finishGoals.length > 0 && <fieldset className="finish-goals" aria-labelledby="finish-goals-title" aria-describedby="finish-goals-hint">
              <div className="finish-goals-heading">
                <span className="finish-goals-icon"><Flag size={16} aria-hidden="true" /></span>
                <div><strong id="finish-goals-title">Выполненные цели</strong><p id="finish-goals-hint">Отметьте цели, которых достигли за сессию.</p></div>
                <output aria-label="Выбрано целей" className="finish-goals-count">{completedGoals.length} / {finishGoals.length}</output>
              </div>
              <div className="finish-goal-options">
                {finishGoals.map((goal, index) => <label key={goal} className="finish-goal-option">
                  <input type="checkbox" autoFocus={index === 0} checked={completedGoals.includes(goal)} disabled={busy}
                    onChange={event => {
                      const checked = event.target.checked
                      setCompletedGoals(previous => checked ? [...previous, goal] : previous.filter(item => item !== goal))
                    }} />
                  <span>{goal}</span><span className="finish-goal-check" aria-hidden="true"><Check size={14} /></span>
                </label>)}
              </div>
            </fieldset>}
            <label className="field">
              <span className="finish-note-title">Что удалось сделать? <span className="muted">По желанию</span></span>
              <textarea autoFocus={!finishGoals.length} rows={3} maxLength={2000} value={text} placeholder="Запишите результат сессии…" onChange={event => setText(event.target.value)} />
            </label>
          </>}
          {modal.type === 'remove' && <p>Игра «{modal.game.name}» будет удалена из списка игр.</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={closeModal}>Отмена</button><button className={'button ' + (modal.type === 'remove' ? 'danger' : 'primary')} disabled={busy}>{modal.type === 'remove' ? 'Удалить' : 'Сохранить сессию'}</button></div>
      </form>}
    </Dialog>}
  </div>
}

function DailyProgress({ data }: { data: Snapshot }) {
  const { settings, seconds, target } = data
  const percent = Math.min(100, Math.floor(seconds * 100 / (2 * target)))
  return <section className="daily-progress" aria-labelledby="daily-title">
    <h2 id="daily-title">Прогресс дня</h2>
    <div className="progress-summary">
      <div><strong>{Math.floor(seconds / 60)}</strong> из {settings.minutes * 2} мин</div>
      <span>{percent}%</span>
    </div>
    <div className="day-meter" role="progressbar" aria-label="Прогресс дня" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      {[0, 1].map(index => <div key={index}><span style={{ width: Math.min(100, Math.max(0, seconds / target - index) * 100) + '%' }} /></div>)}
    </div>
    <div className="stages">
      {[1, 2].map(stage => {
        const done = seconds >= target * stage
        const current = data.phase === stage
        const Icon = stage === 1 ? Sun : Sunset
        return <div className={'stage ' + (done ? 'done' : current ? 'current' : '')} key={stage}>
          <Icon size={20} />
          <div>
            <b>{stage === 1 ? 'Первый этап' : 'Второй этап'}</b>
            <small>{clock(stage === 1 ? settings.first : settings.second)} · {settings.minutes} мин</small>
          </div>
          <span className="stage-state">{done ? <CircleCheck size={18} aria-label="Готово" /> : current ? 'Сейчас' : stage > data.phase ? 'Позже' : 'Не выполнен'}</span>
        </div>
      })}
    </div>
  </section>
}

function GameAccess({ data, open }: { data: Snapshot; open: () => void }) {
  const { settings, locked } = data
  const left = Math.max(0, data.target * data.phase - data.seconds)
  const tracked = data.games.some(game => !game.excluded)
  const blockable = data.games.some(game => !game.excluded && canBlockGame(game))
  const hasFailures = Object.keys(data.failures).length > 0
  const state = !blockable ? 'empty' : hasFailures ? 'error' : locked ? 'locked' : 'available'
  const Icon = { empty: Gamepad2, error: CircleAlert, locked: LockKeyhole, available: ShieldCheck }[state]
  const status = !tracked ? 'Нет отслеживаемых игр' : !blockable ? 'Учёт игрового времени'
    : hasFailures ? 'Блокировка с ограничениями' : locked ? 'Игры заблокированы' : 'Игры доступны'
  const detail = !tracked ? 'Распознанные игры добавятся автоматически.'
    : !blockable ? 'Игровые сессии сохраняются в разделе «Игры».'
    : hasFailures ? 'Проверьте состояние файлов в разделе «Игры».'
    : locked ? 'До разблокировки ещё ' + Math.ceil(left / 60) + ' мин работы.'
    : data.seconds >= 2 * data.target ? 'Цель выполнена. Доступ до ' + clock(settings.first) + '.'
    : 'До ' + clock(settings.second) + '. Второй этап можно выполнить заранее.'
  return <button className="game-access" data-state={state} onClick={open} title="Мои игры">
    <Icon size={22} />
    <span><b>{status}</b><small>{detail}</small></span>
    <ChevronRight size={18} />
  </button>
}

function Home({ data, busy, selection, select, run, add, finish, games, managePriorities }: {
  data: Snapshot; busy: boolean; selection?: number; select: (id: number) => void
  run: (action: Action) => void; add: (name: string) => void; finish: () => void; games: () => void
  managePriorities: (trigger: HTMLButtonElement) => void
}) {
  const startButton = useRef<HTMLButtonElement>(null)
  const running = data.active?.running != null
  const selected = data.activities.find(item => data.active ? item.id === data.active.activity : item.id === selection && !item.archived)
  const goals = selected?.goalsEnabled ? selected.goals ?? [] : []
  const [viewGoals, setViewGoals] = useState(false)
  const time = stopwatch(data.elapsed)
  return <div className="page home">
    <div className="heading">
      <h1>Сегодня</h1>
      <div className="today-date" title={'Начало дня в ' + clock(data.settings.first)}>
        <CalendarDays size={17} /><time dateTime={data.date}>{todayFormat.format(dateOf(data.date))}</time>
      </div>
    </div>
    <section className="timer-panel" aria-label="Фокус-сессия">
      <div className="activity-line">
        {data.active ? <>
          <ActivityMark activity={selected} />
          <strong title={selected?.name}>{selected?.name}</strong>
          <span className="timer-state" data-running={running}><i />{running ? 'Сессия идёт' : 'На паузе'}</span>
        </> : <>
          <ActivityPicker activities={data.activities} summaries={data.activitySummaries} selected={selected} disabled={busy} choose={select} create={add} />
          <button className="icon-button activity-quick-create" title="Новое занятие" aria-label="Новое занятие" disabled={busy} onClick={() => add('')}><Plus size={19} /></button>
        </>}
      </div>
      {/* Keep even sessions over 99 hours inside the dark part of the landscape. */}
      <div className="digits" role="timer" aria-label={'Время: ' + time} style={{ fontSize: 74 / time.length + 'cqi' }}>
        {time.split(':').map((value, index) => <span key={index}>{index > 0 && <i>:</i>}{value}</span>)}
      </div>
      <div className="timer-actions">
        {data.active ? <>
          <button className="button primary" disabled={busy} onClick={() => run({ type: running ? 'pause' : 'resume' })}>
            {running ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}{running ? 'Пауза' : 'Продолжить'}
          </button>
          <button className="button secondary" disabled={busy} onClick={finish}><Square size={13} fill="currentColor" />Завершить</button>
        </> : <button ref={startButton} className="button primary start" disabled={busy || !selected} onClick={() => selected && run({ type: 'start', activity: selected.id })}>
          <Play size={16} fill="currentColor" />Начать сессию
        </button>}
        {goals.length > 0 && <button className="button see-goals" aria-haspopup="dialog" aria-label={'Цели занятия: ' + goals.length} title="Цели занятия" onClick={() => setViewGoals(true)}>
          <Flag size={16} />{goals.length}
        </button>}
      </div>
    </section>
    <div className="day-overview">
      <div className="day-plan">
        <DailyProgress data={data} />
        {data.settings.gameBlocking && <GameAccess data={data} open={games} />}
      </div>
      {data.settings.showPriorityGoals && <PriorityGoals goals={data.priorityGoals} activities={data.activities} busy={busy} sessionActive={!!data.active} manage={managePriorities}
        prepare={activity => { select(activity); requestAnimationFrame(() => startButton.current?.focus()) }} />}
    </div>
    {viewGoals && <Dialog className="session-goals" label="Цели занятия" close={() => setViewGoals(false)}>
      <div className="dialog-heading">
        <ActivityMark activity={selected} big /><div><h2>Цели занятия</h2><p>{selected?.name}</p></div>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={() => setViewGoals(false)}><X size={18} /></button>
      </div>
      <ul tabIndex={0}>{goals.map(goal => <li key={goal}><Flag size={15} />{goal}</li>)}</ul>
    </Dialog>}
  </div>
}

function Preferences({ initial, save, busy, reportError, theme, updates }: {
  initial: Settings; save: (settings: Settings) => void; busy: boolean; reportError: (error: string) => void
  theme: ReturnType<typeof useTheme>; updates: ReactNode
}) {
  const [first, setFirst] = useState(clock(initial.first))
  const [second, setSecond] = useState(clock(initial.second))
  const [minutes, setMinutes] = useState(String(initial.minutes))
  const [notifications, setNotifications] = useState(initial.notifications)
  const [showPriorityGoals, setShowPriorityGoals] = useState(initial.showPriorityGoals)
  const [gameBlocking, setGameBlocking] = useState(initial.gameBlocking)
  const [autostart, setAutostart] = useState<boolean | null>(null)
  const [changing, setChanging] = useState(false)
  useEffect(() => { desktop.autostart().then(setAutostart).catch(error => reportError(String(error))) }, [reportError])
  const toggle = async () => {
    setChanging(true)
    try { setAutostart(await desktop.autostart(!autostart)) }
    catch (error) { reportError(String(error)) }
    finally { setChanging(false) }
  }
  const parse = (time: string) => { const [hours, mins] = time.split(':').map(Number); return hours * 60 + mins }
  const dirty = first !== clock(initial.first) || second !== clock(initial.second) || Number(minutes) !== initial.minutes
    || notifications !== initial.notifications || showPriorityGoals !== initial.showPriorityGoals || gameBlocking !== initial.gameBlocking
  return <div className="page settings-page">
    <div className="heading">
      <h1>Настройки</h1>
      <div className="form-footer">
        <p role="status">{dirty ? 'Есть несохранённые изменения' : 'Настройки сохранены'}</p>
        <button form="preferences" type="submit" className="button primary" disabled={busy || !dirty}><Check size={17} />Сохранить настройки</button>
      </div>
    </div>
    <section className="settings-section">
      <div className="card-heading"><Palette size={20} /><div><h2>Оформление</h2><p>Тема применяется сразу.</p></div></div>
      <ThemePicker {...theme} />
    </section>
    <form id="preferences" onSubmit={event => {
      event.preventDefault()
      save({ first: parse(first), second: parse(second), minutes: Number(minutes), notifications, showPriorityGoals, gameBlocking })
    }}>
      <section className="settings-section">
        <div className="card-heading"><Clock3 size={20} /><div><h2>Расписание</h2><p>Первый этап задаёт начало дня.</p></div></div>
        <div>
          <div className="settings-grid">
            <label className="field">Первый этап<input type="time" required value={first} onChange={event => setFirst(event.target.value)} /></label>
            <label className="field">Второй этап<input type="time" required value={second} onChange={event => setSecond(event.target.value)} /></label>
            <label className="field">Минут на этап<input required type="number" min={1} max={240} value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
          </div>
          <div className="setting-row"><div><b>Блокировка игр</b><p>Блокировать новые запуски до выполнения цели. Учёт времени работает и без блокировки.</p></div><Toggle label="Блокировка игр" value={gameBlocking} disabled={busy} change={() => setGameBlocking(!gameBlocking)} /></div>
        </div>
      </section>
      <section className="settings-section">
        <div className="card-heading"><Bell size={20} /><h2>Приложение</h2></div>
        <div>
          <div className="setting-row"><div><b>Ближайшие цели</b><p>Показывать выбранные цели на главной.</p></div><Toggle label="Ближайшие цели" value={showPriorityGoals} disabled={busy} change={() => setShowPriorityGoals(!showPriorityGoals)} /></div>
          <div className="setting-row"><div><b>Ежечасные напоминания</b><p>О дневной цели и о сессии, когда таймер наберёт 2 часа.</p></div><Toggle label="Ежечасные напоминания" value={notifications} change={() => setNotifications(!notifications)} /></div>
          <div className="setting-row"><div><b>Автозапуск с Windows</b><p>Открывать Afterwork в трее при входе в систему.</p></div><Toggle label="Автозапуск с Windows" value={!!autostart} disabled={changing || autostart === null} change={() => void toggle()} /></div>
        </div>
      </section>
    </form>
    {updates}
  </div>
}

function Toggle({ label, value, change, disabled }: { label: string; value: boolean; change: () => void; disabled?: boolean }) {
  return <button type="button" className="toggle" role="switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={change}><span /></button>
}

const render = () => createRoot(document.getElementById('root')!).render(<App />)
if (import.meta.env.DEV && import.meta.env.MODE === 'preview') {
  void import('./preview').then(({ installPreview }) => {
    installPreview()
    render()
  })
} else {
  render()
}
