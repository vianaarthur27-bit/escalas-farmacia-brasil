'use strict';
/** Registro de histórico (auditoria) de todas as alterações relevantes. */
function audit(db, { userId = null, userName = null, action, entity, entityId = null, branchId = null, summary = null, before = null, after = null }) {
  db.prepare(`INSERT INTO audit_log (user_id,user_name,action,entity,entity_id,branch_id,summary,before_data,after_data)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(userId, userName, action, entity, entityId == null ? null : String(entityId), branchId,
    summary, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after));
}
module.exports = { audit };
