/** Owner-only access. Non-owners get 'not_found' so job existence is not revealed. */
export function authorizeJobAccess(
  callerSub: string,
  job: { ownerSub: string },
): 'allow' | 'not_found' {
  return callerSub !== '' && callerSub === job.ownerSub ? 'allow' : 'not_found';
}
