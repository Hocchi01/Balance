import { shallowRef } from 'vue'
import { defaultAppearance, type Appearance } from '../../shared/appearance'

export const appearance = shallowRef(defaultAppearance)

export function applyAppearance(next: Appearance) {
  document.documentElement.dataset.accent = next.accent
  document.documentElement.style.colorScheme = next.theme
  appearance.value = next
}
