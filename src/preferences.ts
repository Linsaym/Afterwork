// File previews and restricted WebViews can deny access to localStorage itself.
const temporary = new Map<string, string>()

export function readPreference(key: string) {
  try {
    return temporary.get(key) ?? localStorage.getItem(key)
  } catch {
    return null
  }
}

export function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
    temporary.delete(key)
    return true
  } catch {
    temporary.set(key, value)
    return false
  }
}
