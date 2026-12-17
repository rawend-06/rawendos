/** Eenvoudige inschatting van wachtwoordsterkte (0 tot 4) voor de meter. */
export function passwordStrength(password: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!password) return { score: 0, label: '' };
  let score = 0;
  if (password.length >= 10) score++;
  if (password.length >= 14) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password) && /[^a-zA-Z0-9]/.test(password)) score++;
  if (password.length < 10) score = Math.min(score, 1);
  if (/^(.)\1+$/.test(password) || /^(1234|qwer|azer|pass|wacht)/i.test(password)) score = Math.min(score, 1);
  const s = Math.max(1, score) as 1 | 2 | 3 | 4;
  return { score: s, label: ['', 'Zwak', 'Matig', 'Goed', 'Sterk'][s]! };
}
