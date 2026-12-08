/**
 * Backend operations fail with `CODE` or `CODE: detail` (see
 * amplify/functions/_lib/errors.ts). This maps the code to text that is safe
 * to show; raw server detail is never displayed.
 */
export function parseServiceError(raw: string | undefined): { code: string; detail?: string } {
  const m = /^(?:[^:]*Lambda[^:]*:\s*)?([a-z_]+)(?::\s*(.*))?$/s.exec((raw ?? "").trim());
  return m ? { code: m[1], detail: m[2] } : { code: "unknown" };
}

export function serviceErrorMessage(raw: string | undefined): string {
  const { code, detail } = parseServiceError(raw);
  switch (code) {
    case "email_unverified":
      return "Verify your email address before uploading or creating jobs.";
    case "active_limit":
      return "You have the maximum number of active jobs. Wait for one to finish or cancel it.";
    case "daily_limit":
      return "You have reached today's job limit. Try again tomorrow.";
    case "entitlement_required":
      return detail
        ? `Your plan (${detail}) does not include new jobs. Choose a plan on the Billing page.`
        : "A plan is required to create jobs. Choose a plan on the Billing page.";
    case "unsupported_pair":
      return detail
        ? `The language pair ${detail.replace("->", " → ")} is not supported.`
        : "That language pair is not supported.";
    case "upload_missing":
      return "The uploaded file could not be found. Upload it again.";
    case "invalid_transition":
      return "This job can no longer be changed.";
    case "not_found":
      return "That job or file was not found.";
    case "invalid_request":
      return "The request was not valid. Check the file and options and try again.";
    case "forbidden":
    case "unauthorized":
      return "You do not have access to do that.";
    case "billing_disabled":
      return "Billing is not available yet.";
    default:
      return "Something went wrong. Please try again.";
  }
}
