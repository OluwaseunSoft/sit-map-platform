# Architecture Decision Records

An ADR records **one** decision, the options that were real at the time, and the
consequences the programme has to live with. They are written to be *ratified or
rejected* at a gate — not to describe the code that happens to exist.

The programme plan (F7, "Decision register") names the decisions that must be
closed at **G1** before Phase P1 delivery work starts. Each of those is drafted
here as a **Proposed** ADR with a recommendation; the named owner ratifies it by
changing the status to **Accepted** and adding their name and date. Until then it
is a proposal, and anything built against it is provisional.

## Index

| ADR | Decision register | Title | Status | Owner | Gate |
|---|---|---|---|---|---|
| [ADR-01](ADR-01-map-engine-and-tile-stack.md) | D-03 | Map engine & tile stack | Proposed | Architect | G1 |
| [ADR-02](ADR-02-identity-and-transport.md) | D-08 | Authentication/identity service standard & transport | Proposed | Security + Architect | G1 |
| [ADR-03](ADR-03-app6-edition-and-symbol-scope.md) | D-05 | APP-6 edition/profile & symbol scope | Proposed | Product Owner + Sponsor | G1 |
| [ADR-04](ADR-04-ai-roles-and-model-capability-set.md) | D-06 | AI logical roles & local model capability set | Proposed | AI Engineer + Owner | G1 |
| [ADR-05](ADR-05-evidence-lineage-and-immutability.md) | — | Evidence lineage & immutability | Accepted (in build) | Architect | G0 |
| [ADR-06](ADR-06-classification-and-scope-enforcement.md) | — | Classification, clearance & layer-scope enforcement | Accepted (in build) | Security | G0 |
| [ADR-07](ADR-07-fail-closed-external-services.md) | — | Fail-closed external service boundary | Accepted (in build) | Architect | G0 |
| [ADR-08](ADR-08-data-store-and-migration-tool.md) | D-04 | Data store & migration tool | Proposed | Architect | G1 |

ADR-05–07 record decisions the constraints in the plan (principles P1, P6, P5)
already force. They are included so the log reads as one story rather than as
"the four decisions we remembered to write down". ADR-08 is numbered `08` to match
the plan's explicit reference (`D-04 (ADR-08)`) in risk R-02; numbering is never
reused, so gaps are expected.

## Which decisions were already ratified

D-01 (greenfield rebuild) and D-02 (clean start, no migration from the baseline)
were ratified at **G0** and are recorded in the plan itself, not as ADRs. D-07
(budget, currency, contingency) is a sponsor decision outside the architecture
log.

## Status legend

- **Proposed** — drafted, awaiting the named owner's ratification at its gate.
  Do not build a delivery commitment against it.
- **Accepted** — ratified. Superseding it requires a new ADR that references it.
- **Superseded by ADR-nn** — kept for the history, not for guidance.
- **Rejected** — considered and declined; kept so the option is not re-litigated
  from scratch.

## Template

```markdown
# ADR-nn — <title>

- **Status:** Proposed | Accepted | Superseded by ADR-nn | Rejected
- **Decision register:** D-nn (or —)
- **Owner:** <role that ratifies>
- **Gate:** G-n
- **Date raised:** <YYYY-MM-DD>
- **Ratified by / on:** <name> / <YYYY-MM-DD>  (empty until ratified)

## Context
What forces a decision now, and what constraints bound it.

## Decision drivers
The criteria that separate a good option from a bad one here.

## Options considered
Each option, with what it costs and what it buys.

## Recommendation
The option proposed, stated as a single sentence.

## Consequences
What becomes easier, what becomes harder, what must now be maintained, and what
is explicitly out of scope as a result.

## Ratification
What the owner must confirm, and what evidence closes the decision.

## References
Plan sections, risks, and any spike results.
```