import { DEFAULT_SETTINGS, type Settings } from './types.ts';

/** Synthetic profile used by tests and the demo mode. Not anybody's real schedule. */
export const DEMO_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  wake: '07:30', depart: '08:30', school_days: [0, 1, 2, 3, 4],
  transit_out_min: 60, transit_back_min: 90, gym_trip_bus_min: 30, goal_study_min: 420, goal_business_min: 240,
  bed_current: '00:30', bed_target: '23:00', launch_date: '2026-12-14', timezone: 'UTC',
  study_topics: ['Demo: algorithms practice', 'Demo: language revision'],
  profile: { name: 'Demo User', school: 'Demo Campus', home: 'Demo Town', gym: 'Demo Gym' },
};
