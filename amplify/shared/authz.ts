export function authorizeJobAccess(
  callerSub: string,
  job: { ownerSub: string },
): "allow" | "not_found" {
  return callerSub.length > 0 && callerSub === job.ownerSub ? "allow" : "not_found";
}
