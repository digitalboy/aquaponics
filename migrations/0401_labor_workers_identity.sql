-- 0401_labor_workers_identity.sql
-- 为临时工花名册增加手机号与身份证号字段，新建临时工档案时必须至少提供其中之一，防止同名混淆

ALTER TABLE labor_workers ADD COLUMN phone TEXT;
ALTER TABLE labor_workers ADD COLUMN id_card TEXT;
