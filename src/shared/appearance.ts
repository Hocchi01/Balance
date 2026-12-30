export const accents = {
  mint: '薄荷绿', cyan: '湖水青', blue: '海洋蓝', violet: '鸢尾紫', rose: '玫瑰粉', amber: '琥珀橙',
} as const

export type Accent = keyof typeof accents
export type Appearance = { theme: 'dark' | 'light'; accent: Accent }
export const defaultAppearance: Appearance = { theme: 'dark', accent: 'mint' }

export function isAccent(value: unknown): value is Accent {
  return typeof value === 'string' && Object.hasOwn(accents, value)
}
