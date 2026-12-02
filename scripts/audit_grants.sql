-- 由 DBA 在受控变更窗口执行；数据库名和账号按部署环境替换。
-- cms_app 不得持有数据库级 UPDATE/DELETE；MySQL 权限取并集，表级 REVOKE
-- 不会覆盖库级授权。执行后必须以 SHOW GRANTS 核对并留存证据。
GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'%';
REVOKE IF EXISTS UPDATE, DELETE ON cms.audit_logs FROM 'cms_app'@'%';

GRANT SELECT, DELETE ON cms.audit_logs TO 'cms_audit_cleanup'@'%';
REVOKE IF EXISTS INSERT, UPDATE ON cms.audit_logs FROM 'cms_audit_cleanup'@'%';
