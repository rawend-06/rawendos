import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  type Clip,
  addDays,
  addMonths,
  dayOfWeek,
  diffDays,
  type CheckItem,
  type ColorName,
  type Countdown,
  type CountdownInput,
  type Expense,
  type ExpenseCategory,
  type ExpenseInput,
  type SavingsMove,
  type SavingsPot,
  type FixedExpense,
  type LocalDate,
  type Note,
  type NoteFolder,
  type NoteInput,
  type Task,
  type TaskInput,
  type TaskList,
  type TaskPatch,
  type TaskRepeat,
} from '@rawendos/shared';
import { badRequest, notFound } from '../lib/http';

const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------- taken

interface TaskRow {
  id: string;
  list_id: number | null;
  parent_id: string | null;
  title: string;
  notes: string;
  due_date: string | null;
  due_time: string | null;
  repeat: string | null;
  remind_at: string | null;
  important: number;
  priority: number;
  labels: string;
  done_at: number | null;
  sort: number;
  created_at: number;
}

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  listId: r.list_id,
  parentId: r.parent_id,
  title: r.title,
  notes: r.notes,
  dueDate: r.due_date,
  dueTime: r.due_time,
  repeat: r.repeat ? (JSON.parse(r.repeat) as TaskRepeat) : null,
  remindAt: r.remind_at,
  important: !!r.important,
  priority: r.priority,
  labels: JSON.parse(r.labels) as string[],
  doneAt: r.done_at,
  sort: r.sort,
  createdAt: r.created_at,
});

/** Volgende datum van een herhalende taak. */
export function nextDue(date: LocalDate, repeat: TaskRepeat): LocalDate {
  switch (repeat.freq) {
    case 'daily':
      return addDays(date, repeat.interval);
    case 'weekdays': {
      let d = addDays(date, 1);
      while (dayOfWeek(d) === 0 || dayOfWeek(d) === 6) d = addDays(d, 1);
      return d;
    }
    case 'weekly':
      return addDays(date, 7 * repeat.interval);
    case 'monthly':
      return addMonths(date, repeat.interval);
    case 'yearly':
      return addMonths(date, 12 * repeat.interval);
  }
}

export class TaskStore {
  constructor(private readonly sqlite: Database.Database) {}

  lists(userId: number): TaskList[] {
    return this.sqlite.prepare('SELECT id, name, color FROM task_lists WHERE user_id = ? ORDER BY sort, id').all(userId) as TaskList[];
  }

  createList(userId: number, input: { name: string; color: ColorName }): TaskList {
    const sort = (this.sqlite.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM task_lists WHERE user_id = ?').get(userId) as { n: number }).n;
    const id = Number(this.sqlite.prepare('INSERT INTO task_lists (user_id, name, color, sort, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, input.name, input.color, sort, Date.now()).lastInsertRowid);
    return { id, ...input };
  }

  updateList(userId: number, id: number, input: { name: string; color: ColorName }): TaskList {
    if (!this.sqlite.prepare('UPDATE task_lists SET name = ?, color = ? WHERE id = ? AND user_id = ?').run(input.name, input.color, id, userId).changes) throw notFound('Deze lijst bestaat niet.');
    return { id, ...input };
  }

  deleteList(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM task_lists WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Deze lijst bestaat niet.');
  }

  /** Alle niet-verwijderde taken (de app filtert en groepeert zelf; snel genoeg voor duizenden). */
  all(userId: number): Task[] {
    return (this.sqlite.prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY done_at IS NOT NULL, sort, created_at').all(userId) as TaskRow[]).map(toTask);
  }

  get(userId: number, id: string): Task {
    const row = this.sqlite.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as TaskRow | undefined;
    if (!row) throw notFound('Deze taak bestaat niet (meer).');
    return toTask(row);
  }

  private checkRefs(userId: number, listId: number | null | undefined, parentId: string | null | undefined) {
    if (listId && !this.sqlite.prepare('SELECT 1 FROM task_lists WHERE id = ? AND user_id = ?').get(listId, userId)) throw badRequest('Deze lijst bestaat niet.');
    if (parentId) {
      const parent = this.get(userId, parentId);
      if (parent.parentId) throw badRequest('Een subtaak kan zelf geen subtaken hebben.');
    }
  }

  create(userId: number, input: TaskInput): Task {
    this.checkRefs(userId, input.listId, input.parentId);
    const id = randomUUID();
    const now = Date.now();
    // Nieuwe taken bovenaan; subtaken in de volgorde waarin je ze maakt.
    const sort = input.parentId
      ? (this.sqlite.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM tasks WHERE parent_id = ?').get(input.parentId) as { n: number }).n
      : (this.sqlite.prepare('SELECT COALESCE(MIN(sort), 0) - 1 AS n FROM tasks WHERE user_id = ? AND parent_id IS NULL').get(userId) as { n: number }).n;
    this.sqlite
      .prepare(
        'INSERT INTO tasks (id, user_id, list_id, parent_id, title, notes, due_date, due_time, repeat, remind_at, important, priority, labels, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        userId,
        input.parentId ? null : input.listId,
        input.parentId,
        input.title,
        input.notes,
        input.dueDate,
        input.dueDate ? input.dueTime : null,
        input.repeat && input.dueDate ? JSON.stringify(input.repeat) : null,
        input.remindAt,
        input.important ? 1 : 0,
        input.priority,
        JSON.stringify(input.labels),
        sort,
        now,
        now,
      );
    return this.get(userId, id);
  }

  /** Aanpassen. Een herhalende taak afvinken maakt meteen de volgende aan. Geeft die terug. */
  update(userId: number, id: string, patch: TaskPatch): { task: Task; next: Task | null } {
    const t = this.get(userId, id);
    this.checkRefs(userId, patch.listId, patch.parentId);
    const v = { ...t, ...patch };
    if (!v.dueDate) {
      v.dueTime = null;
      v.repeat = null;
    }
    const remindChanged = patch.remindAt !== undefined && patch.remindAt !== t.remindAt;
    let doneAt = t.doneAt;
    if (patch.done === true && !t.doneAt) doneAt = Date.now();
    if (patch.done === false) doneAt = null;
    this.sqlite
      .prepare(
        `UPDATE tasks SET list_id = ?, parent_id = ?, title = ?, notes = ?, due_date = ?, due_time = ?, repeat = ?, remind_at = ?, important = ?, priority = ?, labels = ?, done_at = ?, sort = ?, updated_at = ? ${remindChanged ? ', reminded = 0' : ''} WHERE id = ?`,
      )
      .run(v.listId, v.parentId, v.title, v.notes, v.dueDate, v.dueTime, v.repeat ? JSON.stringify(v.repeat) : null, v.remindAt, v.important ? 1 : 0, v.priority, JSON.stringify(v.labels), doneAt, v.sort, Date.now(), id);

    let next: Task | null = null;
    if (patch.done === true && !t.doneAt && t.repeat && t.dueDate) {
      const due = nextDue(t.dueDate, t.repeat);
      const shift = diffDays(t.dueDate, due);
      next = this.create(userId, {
        listId: t.listId,
        parentId: null,
        title: t.title,
        notes: t.notes,
        dueDate: due,
        dueTime: t.dueTime,
        repeat: t.repeat,
        remindAt: t.remindAt ? `${addDays(t.remindAt.slice(0, 10), shift)}${t.remindAt.slice(10)}` : null,
        important: t.important,
        priority: t.priority,
        labels: t.labels,
      });
      // Subtaken gaan mee, niet afgevinkt.
      for (const sub of this.all(userId).filter((s) => s.parentId === t.id)) {
        this.create(userId, { ...sub, parentId: next.id, dueDate: null, dueTime: null, repeat: null, remindAt: null });
      }
    }
    return { task: this.get(userId, id), next };
  }

  remove(userId: number, id: string) {
    this.get(userId, id);
    this.sqlite.prepare('UPDATE tasks SET deleted_at = ? WHERE (id = ? OR parent_id = ?) AND user_id = ? AND deleted_at IS NULL').run(Date.now(), id, id, userId);
  }

  restore(userId: number, id: string) {
    const row = this.sqlite.prepare('SELECT deleted_at FROM tasks WHERE id = ? AND user_id = ?').get(id, userId) as { deleted_at: number | null } | undefined;
    if (!row?.deleted_at) throw notFound('Er is niets om terug te zetten.');
    this.sqlite.prepare('UPDATE tasks SET deleted_at = NULL WHERE (id = ? OR parent_id = ?) AND deleted_at = ?').run(id, id, row.deleted_at);
  }

  /** Afgewerkte taken wissen (eventueel enkel van één lijst). Geeft de tijd terug om ongedaan te maken. */
  clearDone(userId: number, listId: number | null | 'all'): { count: number; stamp: number } {
    const stamp = Date.now();
    const where = listId === 'all' ? '' : listId === null ? 'AND list_id IS NULL' : 'AND list_id = ?';
    const args = listId === 'all' || listId === null ? [] : [listId];
    const count = this.sqlite
      .prepare(`UPDATE tasks SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL AND done_at IS NOT NULL AND parent_id IS NULL ${where}`)
      .run(stamp, userId, ...args).changes;
    return { count, stamp };
  }

  undoClear(userId: number, stamp: number) {
    this.sqlite.prepare('UPDATE tasks SET deleted_at = NULL WHERE user_id = ? AND deleted_at = ?').run(userId, stamp);
  }

  search(userId: number, q: string, limit = 8): Task[] {
    return (
      this.sqlite
        .prepare("SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR labels LIKE ? ESCAPE '\\') ORDER BY done_at IS NOT NULL, sort LIMIT ?")
        .all(userId, like(q), like(q), like(q), limit) as TaskRow[]
    ).map(toTask);
  }

  /** Herinneringen die nu af moeten gaan. */
  dueReminders(now: string): (Task & { userId: number })[] {
    return (
      this.sqlite.prepare('SELECT * FROM tasks WHERE remind_at IS NOT NULL AND remind_at <= ? AND reminded = 0 AND done_at IS NULL AND deleted_at IS NULL').all(now) as (TaskRow & { user_id: number })[]
    ).map((r) => ({ ...toTask(r), userId: r.user_id }));
  }

  markReminded(id: string) {
    this.sqlite.prepare('UPDATE tasks SET reminded = 1 WHERE id = ?').run(id);
  }
}

// ---------------------------------------------------------------- notities

interface NoteRow {
  id: string;
  folder_id: number | null;
  title: string;
  content: string;
  color: ColorName | null;
  pinned: number;
  created_at: number;
  updated_at: number;
}
const toNote = (r: NoteRow): Note => ({ id: r.id, folderId: r.folder_id, title: r.title, content: r.content, color: r.color, pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at });

export class NoteStore {
  constructor(private readonly sqlite: Database.Database) {}

  folders(userId: number): NoteFolder[] {
    return this.sqlite.prepare('SELECT id, name FROM note_folders WHERE user_id = ? ORDER BY sort, name').all(userId) as NoteFolder[];
  }

  createFolder(userId: number, name: string): NoteFolder {
    const id = Number(this.sqlite.prepare('INSERT INTO note_folders (user_id, name) VALUES (?, ?)').run(userId, name).lastInsertRowid);
    return { id, name };
  }

  renameFolder(userId: number, id: number, name: string): NoteFolder {
    if (!this.sqlite.prepare('UPDATE note_folders SET name = ? WHERE id = ? AND user_id = ?').run(name, id, userId).changes) throw notFound('Deze map bestaat niet.');
    return { id, name };
  }

  deleteFolder(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM note_folders WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Deze map bestaat niet.');
  }

  all(userId: number): Note[] {
    return (this.sqlite.prepare('SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC').all(userId) as NoteRow[]).map(toNote);
  }

  get(userId: number, id: string): Note {
    const row = this.sqlite.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as NoteRow | undefined;
    if (!row) throw notFound('Deze notitie bestaat niet (meer).');
    return toNote(row);
  }

  private checkFolder(userId: number, folderId: number | null | undefined) {
    if (folderId && !this.sqlite.prepare('SELECT 1 FROM note_folders WHERE id = ? AND user_id = ?').get(folderId, userId)) throw badRequest('Deze map bestaat niet.');
  }

  create(userId: number, input: NoteInput): Note {
    this.checkFolder(userId, input.folderId);
    const id = randomUUID();
    const now = Date.now();
    this.sqlite
      .prepare('INSERT INTO notes (id, user_id, folder_id, title, content, color, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, userId, input.folderId, input.title, input.content, input.color, input.pinned ? 1 : 0, now, now);
    return this.get(userId, id);
  }

  update(userId: number, id: string, patch: Partial<NoteInput>): Note {
    const n = { ...this.get(userId, id), ...patch };
    this.checkFolder(userId, patch.folderId);
    this.sqlite
      .prepare('UPDATE notes SET folder_id = ?, title = ?, content = ?, color = ?, pinned = ?, updated_at = ? WHERE id = ?')
      .run(n.folderId, n.title, n.content, n.color, n.pinned ? 1 : 0, Date.now(), id);
    return this.get(userId, id);
  }

  remove(userId: number, id: string) {
    this.get(userId, id);
    this.sqlite.prepare('UPDATE notes SET deleted_at = ? WHERE id = ?').run(Date.now(), id);
  }

  restore(userId: number, id: string) {
    if (!this.sqlite.prepare('UPDATE notes SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(id, userId).changes) throw notFound('Er is niets om terug te zetten.');
  }

  search(userId: number, q: string, limit = 8): Note[] {
    return (
      this.sqlite
        .prepare("SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?")
        .all(userId, like(q), like(q), limit) as NoteRow[]
    ).map(toNote);
  }
}

// ---------------------------------------------------------------- aftellen

interface CountdownRow {
  id: string;
  user_id: number;
  title: string;
  date: string;
  time: string | null;
  color: ColorName;
  emoji: string;
  show_on_dashboard: number;
  created_at: number;
}
const toCountdown = (r: CountdownRow): Countdown => ({
  id: r.id,
  title: r.title,
  date: r.date,
  time: r.time,
  color: r.color,
  emoji: r.emoji,
  showOnDashboard: !!r.show_on_dashboard,
  createdAt: r.created_at,
});

export class CountdownStore {
  constructor(private readonly sqlite: Database.Database) {}

  all(userId: number): Countdown[] {
    return (this.sqlite.prepare('SELECT * FROM countdowns WHERE user_id = ? AND deleted_at IS NULL ORDER BY date, time').all(userId) as CountdownRow[]).map(toCountdown);
  }

  get(userId: number, id: string): Countdown {
    const row = this.sqlite.prepare('SELECT * FROM countdowns WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as CountdownRow | undefined;
    if (!row) throw notFound('Deze aftelling bestaat niet (meer).');
    return toCountdown(row);
  }

  create(userId: number, input: CountdownInput): Countdown {
    const id = randomUUID();
    this.sqlite
      .prepare('INSERT INTO countdowns (id, user_id, title, date, time, color, emoji, show_on_dashboard, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, userId, input.title, input.date, input.time, input.color, input.emoji, input.showOnDashboard ? 1 : 0, Date.now());
    return this.get(userId, id);
  }

  update(userId: number, id: string, patch: Partial<CountdownInput>): Countdown {
    const c = { ...this.get(userId, id), ...patch };
    this.sqlite.prepare('UPDATE countdowns SET title = ?, date = ?, time = ?, color = ?, emoji = ?, show_on_dashboard = ? WHERE id = ?').run(c.title, c.date, c.time, c.color, c.emoji, c.showOnDashboard ? 1 : 0, id);
    return this.get(userId, id);
  }

  remove(userId: number, id: string) {
    this.get(userId, id);
    this.sqlite.prepare('UPDATE countdowns SET deleted_at = ? WHERE id = ?').run(Date.now(), id);
  }

  restore(userId: number, id: string) {
    if (!this.sqlite.prepare('UPDATE countdowns SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(id, userId).changes) throw notFound('Er is niets om terug te zetten.');
  }

  search(userId: number, q: string, limit = 5): Countdown[] {
    return (this.sqlite.prepare("SELECT * FROM countdowns WHERE user_id = ? AND deleted_at IS NULL AND title LIKE ? ESCAPE '\\' ORDER BY date LIMIT ?").all(userId, like(q), limit) as CountdownRow[]).map(toCountdown);
  }

  /** Aftellingen die vandaag aflopen (voor de melding). */
  dueOn(date: LocalDate): (Countdown & { userId: number })[] {
    return (this.sqlite.prepare('SELECT * FROM countdowns WHERE date = ? AND deleted_at IS NULL').all(date) as CountdownRow[]).map((r) => ({ ...toCountdown(r), userId: r.user_id }));
  }
}

// ---------------------------------------------------------------- uitgaven

interface ExpenseRow {
  id: string;
  category_id: number | null;
  amount: number;
  date: string;
  description: string;
  fixed_id: string | null;
  created_at: number;
}
const toExpense = (r: ExpenseRow): Expense => ({ id: r.id, categoryId: r.category_id, amount: r.amount, date: r.date, description: r.description, fixedId: r.fixed_id, createdAt: r.created_at });

interface FixedRow {
  id: string;
  category_id: number | null;
  amount: number;
  description: string;
  day: number;
  start_month: string;
  active: number;
}
const toFixed = (r: FixedRow): FixedExpense => ({ id: r.id, categoryId: r.category_id, amount: r.amount, description: r.description, day: r.day, startMonth: r.start_month, active: !!r.active });

const defaultCategories: [string, ColorName][] = [
  ['Boodschappen', 'green'],
  ['Eten en drinken', 'orange'],
  ['Vervoer', 'blue'],
  ['Wonen', 'violet'],
  ['Abonnementen', 'cyan'],
  ['Vrije tijd', 'pink'],
  ['Gezondheid', 'red'],
  ['Kleding', 'amber'],
  ['Overig', 'slate'],
];

export class ExpenseStore {
  constructor(private readonly sqlite: Database.Database) {}

  categories(userId: number): ExpenseCategory[] {
    const rows = this.sqlite.prepare('SELECT id, name, color, budget FROM expense_categories WHERE user_id = ? ORDER BY sort, id').all(userId) as ExpenseCategory[];
    if (rows.length) return rows;
    // Eerste keer: een handige startset.
    const insert = this.sqlite.prepare('INSERT INTO expense_categories (user_id, name, color, sort) VALUES (?, ?, ?, ?)');
    this.sqlite.transaction(() => defaultCategories.forEach(([name, color], i) => insert.run(userId, name, color, i)))();
    return this.categories(userId);
  }

  private checkCategory(userId: number, id: number | null | undefined) {
    if (id && !this.sqlite.prepare('SELECT 1 FROM expense_categories WHERE id = ? AND user_id = ?').get(id, userId)) throw badRequest('Deze categorie bestaat niet.');
  }

  createCategory(userId: number, input: Omit<ExpenseCategory, 'id'>): ExpenseCategory {
    const sort = (this.sqlite.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM expense_categories WHERE user_id = ?').get(userId) as { n: number }).n;
    const id = Number(this.sqlite.prepare('INSERT INTO expense_categories (user_id, name, color, budget, sort) VALUES (?, ?, ?, ?, ?)').run(userId, input.name, input.color, input.budget, sort).lastInsertRowid);
    return { id, ...input };
  }

  updateCategory(userId: number, id: number, input: Omit<ExpenseCategory, 'id'>): ExpenseCategory {
    if (!this.sqlite.prepare('UPDATE expense_categories SET name = ?, color = ?, budget = ? WHERE id = ? AND user_id = ?').run(input.name, input.color, input.budget, id, userId).changes) throw notFound('Deze categorie bestaat niet.');
    return { id, ...input };
  }

  deleteCategory(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM expense_categories WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Deze categorie bestaat niet.');
  }

  // vaste uitgaven

  fixed(userId: number): FixedExpense[] {
    return (this.sqlite.prepare('SELECT * FROM fixed_expenses WHERE user_id = ? ORDER BY day, description').all(userId) as FixedRow[]).map(toFixed);
  }

  createFixed(userId: number, input: Omit<FixedExpense, 'id' | 'startMonth'>, month: string): FixedExpense {
    this.checkCategory(userId, input.categoryId);
    const id = randomUUID();
    this.sqlite
      .prepare('INSERT INTO fixed_expenses (id, user_id, category_id, amount, description, day, start_month, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, userId, input.categoryId, input.amount, input.description, input.day, month, input.active ? 1 : 0, Date.now());
    return toFixed(this.sqlite.prepare('SELECT * FROM fixed_expenses WHERE id = ?').get(id) as FixedRow);
  }

  updateFixed(userId: number, id: string, input: Omit<FixedExpense, 'id' | 'startMonth'>): FixedExpense {
    this.checkCategory(userId, input.categoryId);
    if (!this.sqlite.prepare('UPDATE fixed_expenses SET category_id = ?, amount = ?, description = ?, day = ?, active = ? WHERE id = ? AND user_id = ?').run(input.categoryId, input.amount, input.description, input.day, input.active ? 1 : 0, id, userId).changes)
      throw notFound('Deze vaste uitgave bestaat niet.');
    return toFixed(this.sqlite.prepare('SELECT * FROM fixed_expenses WHERE id = ?').get(id) as FixedRow);
  }

  deleteFixed(userId: number, id: string) {
    if (!this.sqlite.prepare('DELETE FROM fixed_expenses WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Deze vaste uitgave bestaat niet.');
  }

  /**
   * Vaste uitgaven inboeken tot vandaag: elke maand één keer op de gekozen dag.
   * Werkt ook achteraf (als RawendOS een tijd uit stond). Wis je er een, dan komt ze niet terug.
   */
  bookFixed(userId: number, today: LocalDate) {
    const currentMonth = today.slice(0, 7);
    const insert = this.sqlite.prepare(
      'INSERT OR IGNORE INTO expenses (id, user_id, category_id, amount, date, description, fixed_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const tx = this.sqlite.transaction(() => {
      for (const f of this.fixed(userId).filter((x) => x.active)) {
        for (let month = f.startMonth; month <= currentMonth; month = addMonths(`${month}-01`, 1).slice(0, 7)) {
          const date = `${month}-${String(f.day).padStart(2, '0')}`;
          if (date > today) break;
          insert.run(randomUUID(), userId, f.categoryId, f.amount, date, f.description, f.id, Date.now());
        }
      }
    });
    tx();
  }

  month(userId: number, month: string): Expense[] {
    return (this.sqlite.prepare("SELECT * FROM expenses WHERE user_id = ? AND deleted_at IS NULL AND date LIKE ? ORDER BY date DESC, created_at DESC").all(userId, `${month}-%`) as ExpenseRow[]).map(toExpense);
  }

  between(userId: number, from: LocalDate, to: LocalDate): Expense[] {
    return (this.sqlite.prepare('SELECT * FROM expenses WHERE user_id = ? AND deleted_at IS NULL AND date >= ? AND date <= ? ORDER BY date').all(userId, from, to) as ExpenseRow[]).map(toExpense);
  }

  get(userId: number, id: string): Expense {
    const row = this.sqlite.prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as ExpenseRow | undefined;
    if (!row) throw notFound('Deze uitgave bestaat niet (meer).');
    return toExpense(row);
  }

  create(userId: number, input: ExpenseInput): Expense {
    this.checkCategory(userId, input.categoryId);
    const id = randomUUID();
    this.sqlite.prepare('INSERT INTO expenses (id, user_id, category_id, amount, date, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, userId, input.categoryId, input.amount, input.date, input.description, Date.now());
    return this.get(userId, id);
  }

  update(userId: number, id: string, patch: Partial<ExpenseInput>): Expense {
    const e = { ...this.get(userId, id), ...patch };
    this.checkCategory(userId, patch.categoryId);
    this.sqlite.prepare('UPDATE expenses SET category_id = ?, amount = ?, date = ?, description = ? WHERE id = ?').run(e.categoryId, e.amount, e.date, e.description, id);
    return this.get(userId, id);
  }

  remove(userId: number, id: string) {
    this.get(userId, id);
    this.sqlite.prepare('UPDATE expenses SET deleted_at = ? WHERE id = ?').run(Date.now(), id);
  }

  restore(userId: number, id: string) {
    if (!this.sqlite.prepare('UPDATE expenses SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(id, userId).changes) throw notFound('Er is niets om terug te zetten.');
  }

  search(userId: number, q: string, limit = 6): Expense[] {
    return (this.sqlite.prepare("SELECT * FROM expenses WHERE user_id = ? AND deleted_at IS NULL AND description LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(userId, like(q), limit) as ExpenseRow[]).map(toExpense);
  }
}

// ---------------------------------------------------------------- sparen

type PotInput = Omit<SavingsPot, 'id' | 'balance'>;
interface MoveRow { id: string; pot_id: number; amount: number; date: string; note: string; transfer_id: string | null; created_at: number }
const toMove = (r: MoveRow): SavingsMove => ({ id: r.id, potId: r.pot_id, amount: r.amount, date: r.date, note: r.note, transferId: r.transfer_id, createdAt: r.created_at });

const defaultPots: [string, PotInput['icon'], PotInput['color']][] = [
  ['Bij mijn ouders', 'family', 'violet'],
  ['Bij mezelf', 'self', 'blue'],
  ['Cash', 'cash', 'green'],
];

export class SavingsStore {
  constructor(private readonly sqlite: Database.Database) {}

  pots(userId: number): SavingsPot[] {
    const rows = this.sqlite
      .prepare(
        `SELECT p.id, p.name, p.icon, p.color, p.goal, COALESCE(SUM(m.amount), 0) AS balance
         FROM savings_pots p LEFT JOIN savings_moves m ON m.pot_id = p.id AND m.deleted_at IS NULL
         WHERE p.user_id = ? GROUP BY p.id ORDER BY p.sort, p.id`,
      )
      .all(userId) as SavingsPot[];
    if (rows.length) return rows;
    // Eerste keer: de drie potjes klaarzetten.
    const insert = this.sqlite.prepare('INSERT INTO savings_pots (user_id, name, icon, color, sort) VALUES (?, ?, ?, ?, ?)');
    this.sqlite.transaction(() => defaultPots.forEach(([name, icon, color], i) => insert.run(userId, name, icon, color, i)))();
    return this.pots(userId);
  }

  private checkPot(userId: number, id: number) {
    if (!this.sqlite.prepare('SELECT 1 FROM savings_pots WHERE id = ? AND user_id = ?').get(id, userId)) throw notFound('Dit spaarpotje bestaat niet.');
  }

  createPot(userId: number, input: PotInput): SavingsPot {
    const sort = (this.sqlite.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM savings_pots WHERE user_id = ?').get(userId) as { n: number }).n;
    const id = Number(this.sqlite.prepare('INSERT INTO savings_pots (user_id, name, icon, color, goal, sort) VALUES (?, ?, ?, ?, ?, ?)').run(userId, input.name, input.icon, input.color, input.goal, sort).lastInsertRowid);
    return { id, ...input, balance: 0 };
  }

  updatePot(userId: number, id: number, input: PotInput): SavingsPot {
    if (!this.sqlite.prepare('UPDATE savings_pots SET name = ?, icon = ?, color = ?, goal = ? WHERE id = ? AND user_id = ?').run(input.name, input.icon, input.color, input.goal, id, userId).changes) throw notFound('Dit spaarpotje bestaat niet.');
    return this.pots(userId).find((p) => p.id === id)!;
  }

  deletePot(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM savings_pots WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Dit spaarpotje bestaat niet.');
  }

  moves(userId: number, limit = 200): SavingsMove[] {
    return (this.sqlite.prepare('SELECT * FROM savings_moves WHERE user_id = ? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC LIMIT ?').all(userId, limit) as MoveRow[]).map(toMove);
  }

  /** Geld erbij of eruit; met `toPotId` verplaatsen (twee boekingen die samen horen). */
  addMove(userId: number, input: { potId: number; amount: number; date: string; note: string; toPotId: number | null }): SavingsMove[] {
    this.checkPot(userId, input.potId);
    if (input.toPotId !== null) this.checkPot(userId, input.toPotId);
    const insert = this.sqlite.prepare('INSERT INTO savings_moves (id, user_id, pot_id, amount, date, note, transfer_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const now = Date.now();
    const ids: string[] = [];
    this.sqlite.transaction(() => {
      const transfer = input.toPotId !== null ? randomUUID() : null;
      ids.push(randomUUID());
      insert.run(ids[0], userId, input.potId, transfer ? -input.amount : input.amount, input.date, input.note, transfer, now);
      if (transfer) {
        ids.push(randomUUID());
        insert.run(ids[1], userId, input.toPotId, input.amount, input.date, input.note, transfer, now);
      }
    })();
    return ids.map((id) => toMove(this.sqlite.prepare('SELECT * FROM savings_moves WHERE id = ?').get(id) as MoveRow));
  }

  /** Verwijderen of terugzetten; bij een verplaatsing gaan beide helften mee. */
  private setDeleted(userId: number, id: string, deleted: boolean) {
    const row = this.sqlite.prepare('SELECT transfer_id FROM savings_moves WHERE id = ? AND user_id = ? AND deleted_at IS ' + (deleted ? 'NULL' : 'NOT NULL')).get(id, userId) as { transfer_id: string | null } | undefined;
    if (!row) throw notFound(deleted ? 'Deze boeking bestaat niet (meer).' : 'Er is niets om terug te zetten.');
    const at = deleted ? Date.now() : null;
    if (row.transfer_id) this.sqlite.prepare('UPDATE savings_moves SET deleted_at = ? WHERE transfer_id = ? AND user_id = ?').run(at, row.transfer_id, userId);
    else this.sqlite.prepare('UPDATE savings_moves SET deleted_at = ? WHERE id = ?').run(at, id);
  }

  removeMove(userId: number, id: string) {
    this.setDeleted(userId, id, true);
  }

  restoreMove(userId: number, id: string) {
    this.setDeleted(userId, id, false);
  }
}

// ---------------------------------------------------------------- losse meeneemlijst per dag + klembord

export class DayItemStore {
  constructor(private readonly sqlite: Database.Database) {}

  get(userId: number, date: LocalDate): CheckItem[] {
    const row = this.sqlite.prepare('SELECT items FROM day_items WHERE user_id = ? AND date = ?').get(userId, date) as { items: string } | undefined;
    return row ? (JSON.parse(row.items) as CheckItem[]) : [];
  }

  set(userId: number, date: LocalDate, items: CheckItem[]) {
    if (!items.length) this.sqlite.prepare('DELETE FROM day_items WHERE user_id = ? AND date = ?').run(userId, date);
    else this.sqlite.prepare('INSERT INTO day_items (user_id, date, items) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET items = excluded.items').run(userId, date, JSON.stringify(items));
  }
}

export class ClipStore {
  constructor(private readonly sqlite: Database.Database) {}

  add(userId: number, text: string) {
    const id = randomUUID();
    this.sqlite.prepare('INSERT INTO clips (id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(id, userId, text, Date.now());
    // Maximaal 200 bewaren per gebruiker.
    this.sqlite.prepare('DELETE FROM clips WHERE user_id = ? AND id NOT IN (SELECT id FROM clips WHERE user_id = ? ORDER BY created_at DESC LIMIT 200)').run(userId, userId);
    return { id, text, createdAt: Date.now() };
  }

  list(userId: number) {
    return this.sqlite.prepare('SELECT id, text, created_at AS createdAt FROM clips WHERE user_id = ? ORDER BY created_at DESC LIMIT 200').all(userId) as Clip[];
  }

  remove(userId: number, id: string) {
    this.sqlite.prepare('DELETE FROM clips WHERE id = ? AND user_id = ?').run(id, userId);
  }
  clear(userId: number) {
    this.sqlite.prepare('DELETE FROM clips WHERE user_id = ?').run(userId);
  }
}

/** Oude verwijderde dingen (na 30 dagen) en oude herinneringslogs opruimen. */
export function purgeDeleted(sqlite: Database.Database) {
  const before = Date.now() - 30 * 86_400_000;
  for (const table of ['events', 'tasks', 'notes', 'countdowns', 'savings_moves']) sqlite.prepare(`DELETE FROM ${table} WHERE deleted_at IS NOT NULL AND deleted_at < ?`).run(before);
  // Gewiste vaste uitgaven blijven als "gewist" bestaan, anders boekt RawendOS ze opnieuw in.
  sqlite.prepare('DELETE FROM expenses WHERE deleted_at IS NOT NULL AND deleted_at < ? AND fixed_id IS NULL').run(before);
  sqlite.prepare('DELETE FROM reminder_log WHERE at < ?').run(Date.now() - 60 * 86_400_000);
}
