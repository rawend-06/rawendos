export const settingsTabs = [
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Beveiliging', own: true },
  { id: 'users', label: 'Gebruikers', admin: true },
  { id: 'notifications', label: 'Meldingen' },
  { id: 'phone', label: 'Gsm koppelen', own: true },
  { id: 'personal', label: 'Agenda en dag' },
  { id: 'appearance', label: 'Weergave en app' },
] as const;
export type SettingsTab = (typeof settingsTabs)[number]['id'];
