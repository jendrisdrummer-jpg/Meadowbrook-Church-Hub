// A made-up theme used only to exercise the generic palette engine (no real theme ships yet: Harbor and the rest arrive in WD5+).
// It declares schemes as slots, never colours, and uses every slot kind, so the sweep tests cover the whole engine.
export const fixtureTheme = {
  id: 'fixture', name: 'Fixture',
  palettes: {
    warm: { label: 'Warm', primary: '#9a4426', secondary: '#c98b3a', accent: '#d9822b', dark: '#2a1d16', light: '#f7f1e8' },
    cool: { label: 'Cool', primary: '#1d5f8a', secondary: '#4aa3a2', accent: '#e0a030', dark: '#10202c', light: '#eef3f6' },
    // a dark theme's alternate with a light page and the optional fields
    paged: { label: 'Paged', primary: '#222222', secondary: '#555555', accent: '#cc4a1d', dark: '#0e0e0e', light: '#fafafa', page: '#f3f3f1', tint: '#e6e6e0', strong: '#111111' },
  },
  schemes: {
    light: { tone: 'light', slots: { bg: 'light', surface: 'mix(light, primary, 0.06)', text: 'dark', muted: 'mix(dark, light, 0.35)', heading: 'dark', link: 'primary', button: 'accent', line: 'mix(dark, light, 0.5)', hair: 'mix(dark, light, 0.85)', deco: 'primary', kicker: 'secondary', accent: 'primary', overlay: 'dark' } },
    alt: { tone: 'light', slots: { bg: 'tint', surface: 'page', text: 'dark', muted: 'mix(dark, light, 0.35)', link: 'primary', button: 'primary', deco: 'secondary', kicker: 'primary' } },
    dark: { tone: 'dark', slots: { bg: 'dark', surface: 'mix(dark, light, 0.08)', text: 'light', muted: 'mix(light, dark, 0.3)', heading: 'light', link: 'accent', button: 'accent', line: 'mix(light, dark, 0.5)', deco: 'accent', kicker: 'accent', accent: 'accent', overlay: 'dark' } },
    brand: { tone: 'colour', slots: { bg: 'accent', surface: 'mix(accent, white, 0.15)', text: 'dark', muted: 'mix(dark, accent, 0.2)', link: 'dark', button: 'dark', deco: 'dark', kicker: 'dark', accent: 'dark', overlay: 'dark' } },
    // a theme that fixes its neutral (a cream page that must keep its colour)
    cream: { tone: 'light', fixed: true, slots: { bg: 'light', text: 'dark', link: 'primary', button: 'primary', accent: 'primary' } },
  },
};
