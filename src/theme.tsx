import { useLayoutEffect, useState } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { readPreference, savePreference } from './preferences'

const choices = [
  { value: 'light', label: 'Светлая', icon: Sun },
  { value: 'dark', label: 'Тёмная', icon: Moon },
  { value: 'system', label: 'Как в Windows', icon: Monitor },
] as const
type Theme = typeof choices[number]['value']
const storageKey = 'afterwork.theme'
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function readTheme(): Theme {
  const saved = readPreference(storageKey)
  return saved === 'dark' || saved === 'system' ? saved : 'light'
}

function applyTheme(theme: Theme) {
  const resolved = theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : theme
  const root = document.documentElement
  if (root.dataset.theme === resolved) return
  if (root.dataset.theme) root.classList.add('theme-motion')
  root.dataset.theme = resolved
  const color = getComputedStyle(root).getPropertyValue('--paper').trim()
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
}

// Resolve before React mounts, including when the window starts hidden in the tray.
const initialTheme = readTheme()
applyTheme(initialTheme)

export function useTheme(reportError: (message: string) => void) {
  const [theme, setTheme] = useState(initialTheme)
  useLayoutEffect(() => {
    const sync = () => applyTheme(theme)
    sync()
    if (theme !== 'system') return
    systemDark.addEventListener('change', sync)
    return () => systemDark.removeEventListener('change', sync)
  }, [theme])

  function choose(value: Theme) {
    setTheme(value)
    if (!savePreference(storageKey, value)) {
      reportError('Не удалось запомнить тему. Она будет действовать до перезапуска.')
    }
  }
  return { theme, choose }
}

export function ThemePicker({ theme, choose, compact = false }: ReturnType<typeof useTheme> & { compact?: boolean }) {
  return <fieldset className={compact ? 'theme-switch' : 'theme-options'} aria-label="Тема оформления">
    {choices.map(({ value, label, icon: Icon }) => <label key={value} title={label} data-choice={value}>
      <input type="radio" name={compact ? 'sidebar-theme' : 'settings-theme'} aria-label={label}
        value={value} checked={value === theme} onChange={() => choose(value)} />
      {compact ? <Icon size={18} aria-hidden="true" /> : <>
        <span className="theme-sample" aria-hidden="true" />
        <span className="theme-label"><Icon size={16} aria-hidden="true" />{label}
          <span className="theme-check"><Check size={13} aria-hidden="true" /></span>
        </span>
      </>}
    </label>)}
  </fieldset>
}
