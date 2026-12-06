-- 为全厂共享 assets 表增加可读中文分类名，并将历史无语义 ID/单字母分类升级为语义化编码
ALTER TABLE assets ADD COLUMN category_label TEXT NOT NULL DEFAULT '工具工器具';

UPDATE assets
SET id = 'GM01-TOOL-2612-001',
    category = 'hand_tool',
    category_label = '工具工器具'
WHERE id = 'AUTO-A0FEC781';
