export const SCHEMA_VERSION = "2026.02";
export function schemaUpdateStatements() {
  // Sabit DDL içinde SQL fonksiyon gövdeleri veya noktalı virgüllü değerler yoktur.
  return SCHEMA_UPDATE_SQL.split(";").map(statement => statement.trim()).filter(Boolean);
}
// Sabit ve idempotent DDL. Kullanıcı tarafından yüklenen SQL asla çalıştırılmaz.
export const SCHEMA_UPDATE_SQL = `
CREATE TABLE IF NOT EXISTS public.app_settings (
  id text PRIMARY KEY DEFAULT 'global', data jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text NOT NULL,
  description text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.schema_versions (
  id text PRIMARY KEY, installed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.personnel ADD COLUMN IF NOT EXISTS staff_group text NOT NULL DEFAULT 'SAGLIK';
ALTER TABLE public.personnel ADD COLUMN IF NOT EXISTS avatar_data text;
ALTER TABLE public.personnel ADD COLUMN IF NOT EXISTS avatar_mime text;
ALTER TABLE public.personnel ADD COLUMN IF NOT EXISTS avatar_updated_at timestamptz;
ALTER TABLE public.shift_schedules ADD COLUMN IF NOT EXISTS column_key text;
ALTER TABLE public.duty_columns ADD COLUMN IF NOT EXISTS staff_group text NOT NULL DEFAULT 'SAGLIK';
INSERT INTO public.schema_versions (id) VALUES ('2026-01-settings-import') ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS ss_dept_date ON public.shift_schedules (department_id, schedule_date);
CREATE INDEX IF NOT EXISTS ss_personnel_date ON public.shift_schedules (personnel_id, schedule_date);
CREATE INDEX IF NOT EXISTS te_date ON public.timesheet_entries (entry_date);
CREATE INDEX IF NOT EXISTS lr_personnel_status ON public.leave_requests (personnel_id, status);
CREATE INDEX IF NOT EXISTS lr_dates ON public.leave_requests (start_date, end_date);
CREATE INDEX IF NOT EXISTS p_dept_active ON public.personnel (department_id, is_active);
CREATE INDEX IF NOT EXISTS p_group_active ON public.personnel (staff_group, is_active);
CREATE INDEX IF NOT EXISTS p_tc_no ON public.personnel (tc_no);
CREATE INDEX IF NOT EXISTS pd_department ON public.personnel_departments (department_id);
CREATE INDEX IF NOT EXISTS dc_dept_period_group ON public.duty_columns (department_id, period_year, period_month, staff_group);
CREATE INDEX IF NOT EXISTS swap_requester ON public.shift_swap_requests (requester_id);
CREATE INDEX IF NOT EXISTS swap_target ON public.shift_swap_requests (target_personnel_id);
CREATE INDEX IF NOT EXISTS swap_requester_shift ON public.shift_swap_requests (requester_shift_id);
CREATE INDEX IF NOT EXISTS swap_target_shift ON public.shift_swap_requests (target_shift_id);
CREATE INDEX IF NOT EXISTS tpl_dept ON public.shift_templates (department_id);
CREATE INDEX IF NOT EXISTS wo_dept_period ON public.weekly_overrides (department_id, period_year, period_month);
CREATE INDEX IF NOT EXISTS ann_dept ON public.announcements (department_id);
CREATE INDEX IF NOT EXISTS ann_created ON public.announcements (created_at);
CREATE INDEX IF NOT EXISTS log_created ON public.activity_logs (created_at);
CREATE INDEX IF NOT EXISTS backup_created ON public.db_backups (created_at);
INSERT INTO public.schema_versions (id) VALUES ('2026-02-performans-indeksleri') ON CONFLICT (id) DO NOTHING;
`;

/**
 * Performans indeksleri (tek kaynak). `drizzle/0001_perf_indexes.sql` bu
 * listeyi Drizzle şemasından üretir; aynı adlar burada **IF NOT EXISTS** ile
 * tekrarlanır ki mevcut kurulumlar (Windows paketi) şemayı güncellediğinde ya
 * da ilk açılışta indekse kavuşsun.
 *
 * Neden gerekli: ölçüldü — 400 personel / 125.000 nöbet kaydı olan bir
 * kurulumda servis silme FK kontrolleri nedeniyle **4,9 saniye** sürüyordu ve
 * ay çizelgesi tam tarama ile okunuyordu.
 */
export const PERF_INDEX_SQL: string[] = [
  `CREATE INDEX IF NOT EXISTS ss_dept_date ON public.shift_schedules (department_id, schedule_date)`,
  `CREATE INDEX IF NOT EXISTS ss_personnel_date ON public.shift_schedules (personnel_id, schedule_date)`,
  `CREATE INDEX IF NOT EXISTS te_date ON public.timesheet_entries (entry_date)`,
  `CREATE INDEX IF NOT EXISTS lr_personnel_status ON public.leave_requests (personnel_id, status)`,
  `CREATE INDEX IF NOT EXISTS lr_dates ON public.leave_requests (start_date, end_date)`,
  `CREATE INDEX IF NOT EXISTS p_dept_active ON public.personnel (department_id, is_active)`,
  `CREATE INDEX IF NOT EXISTS p_group_active ON public.personnel (staff_group, is_active)`,
  `CREATE INDEX IF NOT EXISTS p_tc_no ON public.personnel (tc_no)`,
  `CREATE INDEX IF NOT EXISTS pd_department ON public.personnel_departments (department_id)`,
  `CREATE INDEX IF NOT EXISTS dc_dept_period_group ON public.duty_columns (department_id, period_year, period_month, staff_group)`,
  `CREATE INDEX IF NOT EXISTS swap_requester ON public.shift_swap_requests (requester_id)`,
  `CREATE INDEX IF NOT EXISTS swap_target ON public.shift_swap_requests (target_personnel_id)`,
  `CREATE INDEX IF NOT EXISTS swap_requester_shift ON public.shift_swap_requests (requester_shift_id)`,
  `CREATE INDEX IF NOT EXISTS swap_target_shift ON public.shift_swap_requests (target_shift_id)`,
  `CREATE INDEX IF NOT EXISTS tpl_dept ON public.shift_templates (department_id)`,
  `CREATE INDEX IF NOT EXISTS wo_dept_period ON public.weekly_overrides (department_id, period_year, period_month)`,
  `CREATE INDEX IF NOT EXISTS ann_dept ON public.announcements (department_id)`,
  `CREATE INDEX IF NOT EXISTS ann_created ON public.announcements (created_at)`,
  `CREATE INDEX IF NOT EXISTS log_created ON public.activity_logs (created_at)`,
  `CREATE INDEX IF NOT EXISTS backup_created ON public.db_backups (created_at)`,
];

/** Açılışta bir kez düşülen sürüm işareti (schema_versions). */
export const PERF_INDEX_VERSION = "2026-02-performans-indeksleri";
