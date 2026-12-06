-- 0402_labor_plan_workers.sql
-- 为明日用工计划表增加拟派人员名单字段 (planned_workers_json)

ALTER TABLE labor_daily_plans ADD COLUMN planned_workers_json TEXT NOT NULL DEFAULT '[]';
