import type { Min } from './time.ts';

export type Cat = 'study' | 'business' | 'sport' | 'finance' | 'leisure' | 'task' | 'meal' | 'sleep'
  | 'transit' | 'school' | 'work' | 'prep' | 'event';
export type Mode = 'normal' | 'lightened' | 'recovery' | 'emergency' | 'free' | 'night';
function detectTimezone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}
export const MODE_LABEL: Record<Mode, string> = {
  normal: 'Normal', lightened: 'Allégé', recovery: 'Récupération après travail de nuit',
  emergency: 'Urgence scolaire', free: 'Journée libre', night: 'Travail de nuit',
};

export interface Settings {
  wake: string; depart: string; school_days: number[];
  transit_out_min: number; transit_back_min: number; transit_source: 'declared' | 'learned';
  school_end_default: string; school_end_known_default: boolean;
  bed_current: string; bed_target: string; bed_step_min: number; sleep_hours: number; sleep_deficit_warn_min: number;
  launch_date: string; timezone: string;
  weekend_wake: string; wind_down_min: number;
  gym_trip_car_min: number; gym_trip_bus_min: number; sport_weekly: number;
  sport_start_min: number; sport_max_min: number; shower_min: number;
  shift_default_start: string; shift_default_end: string; shift_travel_min: number | null; post_shift_wind_min: number;
  goal_study_min: number; goal_business_min: number; goal_finance_min: number; leisure_daily_min: number; leisure_floor_min: number; leisure_min_chunk: number;
  free_margin_min: number; free_margin_off_min: number; decompress_min: number;
  study_daily_min: number;
  dinner_min: number; lunch_min: number;
  transit_activity: boolean; margin_min: number; min_block_min: number; max_tasks_per_day: number;
  study_topics: string[];
  notify_enabled: boolean; notify_lead_min: number; notify_transit_lead_min: number; notify_all: boolean;
  lang: 'en' | 'fr'; setup_done: boolean; demo_mode: boolean;
  profile: { name: string; school: string; home: string; gym: string };
}

/** Neutral defaults: nothing personal. Every value is editable in Settings (or via the first-run setup). */
export const DEFAULT_SETTINGS: Settings = {
  wake: '07:00', depart: '08:00', school_days: [0, 1, 2, 3, 4],
  transit_out_min: 30, transit_back_min: 30, transit_source: 'declared',
  school_end_default: '17:00', school_end_known_default: false,
  bed_current: '23:00', bed_target: '23:00', bed_step_min: 15, sleep_hours: 8, sleep_deficit_warn_min: 60,
  // 1970-01-01 = no calibration period and no gradual ramp-up: the first-run setup may set a real start date.
  launch_date: '1970-01-01', timezone: detectTimezone(),
  weekend_wake: '09:00', wind_down_min: 20,
  gym_trip_car_min: 10, gym_trip_bus_min: 20, sport_weekly: 2,
  sport_start_min: 40, sport_max_min: 60, shower_min: 15,
  shift_default_start: '21:00', shift_default_end: '06:00', shift_travel_min: null, post_shift_wind_min: 30, // unknown shift travel time is never invented
  goal_study_min: 300, goal_business_min: 180, goal_finance_min: 60, leisure_daily_min: 150, leisure_floor_min: 60, leisure_min_chunk: 60,
  free_margin_min: 30, free_margin_off_min: 60, decompress_min: 30,
  study_daily_min: 60,
  dinner_min: 40, lunch_min: 40,
  transit_activity: false, margin_min: 10, min_block_min: 25, max_tasks_per_day: 3,
  study_topics: ['Study'],
  notify_enabled: true, notify_lead_min: 5, notify_transit_lead_min: 15, notify_all: false,
  lang: 'en', setup_done: false, demo_mode: false,
  profile: { name: '', school: '', home: '', gym: '' },
};

export interface DayState {
  school_end?: string; mode?: Mode; car?: boolean; no_school?: boolean;
  fatigue?: boolean; bad_sleep?: boolean; delay_out?: number; delay_back?: number;
  /** Coucher choisi (HH:MM) pour la nuit qui commence ce soir. */
  bed?: string;
  /** Réveil exceptionnel (HH:MM) du jour, remplace l'heure de réveil habituelle. */
  wake?: string;
}
export interface Shift { id: number; start: string; end: string; status?: string; travel_min?: number | null }
export interface Pin { id: number; date: string; title: string; cat: Cat; start: string; end: string; task_key?: string | null }
export interface Ev { id: number; title: string; start: string; end?: string; kind: 'fixed' | 'deadline'; cat?: Cat }
export interface Task {
  id: number; title: string; cat: Cat; est_min: number; due?: string | null; status: string;
  not_before?: string | null; postponed: number; recur?: string | null; priority?: number | null; track?: string | null;
}
export interface Done { id?: number; date: string; start: string; end: string; cat: Cat; title: string; task_key?: string | null; minutes: number; status?: 'done' | 'skipped' }

export interface PlanInput {
  now: string; settings: Settings; days: Record<string, DayState>;
  shifts: Shift[]; events: Ev[]; tasks: Task[]; done: Done[]; pins?: Pin[];
  /** Sommeil réel saisi : date de réveil → minutes. */
  sleep_real?: Record<string, number>;
  biz_next_action?: string | null;
}
export interface Item {
  key: string; title: string; cat: Cat; start: Min; end: Min; fixed: boolean;
  why?: string; notify?: boolean; overlay?: boolean; task_id?: number; task_key?: string; reduced?: boolean; pin?: number;
}
export interface PItem extends Omit<Item, 'start' | 'end'> { start: string; end: string; status: 'done' | 'skipped' | 'active' | 'planned' | 'past' }
export interface Conflict { kind: 'fixed-overlap' | 'sleep-cut' | 'unplaced' | 'unknown'; text: string; keys: string[] }
export interface SleepInfo {
  /** Nuit à venir (qui commence ce soir). */
  bed: string | null; wake: string | null; planned_min: number | null; deficit_min: number | null; bed_for_goal: string | null;
  /** Nuit passée (terminée ce matin). */
  last: { start: string; end: string; planned_min: number; real_min: number | null; deficit_min: number } | null;
}
export interface DayPlan {
  date: string; mode: Mode; items: PItem[]; conflicts: Conflict[]; notes: string[];
  mode_reason: string; calibration: boolean; free_min: number; free_blocks: { start: string; end: string }[]; margin_target_min: number;
  sleep: SleepInfo;
  /** Propositions (jamais appliquées d'office) : `text` à afficher, `say` = déclaration à envoyer si l'utilisateur accepte. */
  suggestions: { text: string; say: string; label: string }[];
  deadlines: { title: string }[]; deferred_tasks: { id: number; title: string; reason: string }[];
}
export interface WeekPlan {
  week_start: string; days: DayPlan[];
  goals: Record<string, { goal: number; done: number; planned: number; planned_open: number; remaining: number; reduced: boolean; note?: string }>;
  calibration: boolean;
  notes: string[];
}
