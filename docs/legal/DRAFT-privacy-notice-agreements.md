# DRAFT: privacy notice change for signed adoption agreements

**Status: draft for the owner to approve. Not published and not served by the gateway.**
Do not merge this text into `docs/legal/privacy.md` until the owner (and the DPO) approve it.
Issue: #1954.

## Suggested addition (adoption applications section)

> **Adoption agreements.** If a rescue asks you to sign an adoption agreement through Adopt Don't
> Shop, we record the name you type, the time you signed, which version of the agreement you
> signed, and a PDF copy of it. This is a simple electronic signature, not an advanced or
> qualified one. We keep it so you and the rescue each have proof of what was agreed. We use it
> under our contract with you and, if you later ask us to erase your data, because we may need it
> to establish, exercise or defend legal claims (UK GDPR Article 17(3)(e)). We keep the signed
> agreement for 6 years after the rescue approved your application, then delete it. Until then
> we keep it even if you ask us to erase your account; we erase or anonymise most of the rest of your application data.

## Notes for the approver

- The 6 year period matches the adoption applications row in `docs/GDPR-ROPA.md` (counted from approval; adoption does not restart it).
- Erasure of the rest of the application is not complete today (user id, referee details, timeline notes and status transitions stay). Check the wording above against what erasure really does before approving.
- The erasure confirmation shown to a user who requests erasure should mention that the signed
  agreement is kept. That is a UI change, out of scope for this backend task.
