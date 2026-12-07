import { fetchAuthSession } from "aws-amplify/auth";

/**
 * Returns the current Cognito access token (refreshed by Amplify when
 * expired), or null when there is no signed-in session.
 */
export async function getAccessToken(): Promise<string | null> {
  try {
    const { tokens } = await fetchAuthSession();
    return tokens?.accessToken?.toString() ?? null;
  } catch {
    return null;
  }
}
