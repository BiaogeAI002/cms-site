-- 由 DBA 在受控变更窗口执行；数据库名和账号按部署环境替换。
GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'%';
REVOKE IF EXISTS UPDATE, DELETE ON cms.audit_logs FROM 'cms_app'@'%';

GRANT SELECT, DELETE ON cms.audit_logs TO 'cms_audit_cleanup'@'%';
REVOKE IF EXISTS INSERT, UPDATE ON cms.audit_logs FROM 'cms_audit_cleanup'@'%';
