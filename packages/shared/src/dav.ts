import { z } from 'zod';

/** App-wachtwoorden: je agenda op een gsm of laptop, zonder je echte wachtwoord te geven. */
export const appPasswordSchema = z.object({ name: z.string().trim().min(1, 'Geef een naam, bv. iPhone').max(40, 'Maximaal 40 tekens') });

export interface AppPassword {
  id: number;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface AppPasswordList {
  /** Het adres dat je in je agenda-app invult. */
  origin: string;
  items: AppPassword[];
}

/** Het wachtwoord zelf zie je maar één keer. */
export interface CreatedAppPassword extends AppPassword {
  password: string;
}
