package bank.fraud.cases

import java.sql.Connection

/** Decision History: writes down who decided what and why. A row is never changed or deleted. */
class DecisionHistory(private val db: Connection) {
    fun add(caseId: String, decision: CaseDecision, analyst: String) {
        db.prepareStatement("insert into decisions (case_id, released, reason, analyst) values (?, ?, ?, ?)").use {
            it.setString(1, caseId)
            it.setBoolean(2, decision.release)
            it.setString(3, decision.reason)
            it.setString(4, analyst)
            it.executeUpdate()
        }
    }
}
