package bank.fraud.cases

import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/** Case Endpoint: opens a case for each held payment, lists the open ones and takes the analyst's decision. */
fun Route.cases(store: CaseStore, history: DecisionHistory) {
    post("/cases") { call.respond(store.open(call.receive<NewCase>())) }

    get("/cases") { call.respond(store.openCases()) }

    post("/cases/{id}/decision") {
        val id = call.parameters["id"]!!
        val decision = call.receive<CaseDecision>()
        store.close(id, decision.release)
        history.add(id, decision)
        call.respond(mapOf("case" to id))
    }
}

data class NewCase(val account: String, val payee: String, val score: Double)

data class CaseDecision(val release: Boolean, val reason: String, val analyst: String)

interface CaseStore {
    fun open(case: NewCase): String
    fun openCases(): List<NewCase>
    fun close(id: String, release: Boolean)
}
