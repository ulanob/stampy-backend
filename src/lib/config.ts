export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const clientIds = [
  requireEnv('COGNITO_APP_CLIENT_ID'),
  process.env.COGNITO_MOBILE_CLIENT_ID,
].filter((id): id is string => !!id);

export const cognitoConfig = {
  userPoolId: requireEnv('COGNITO_USER_POOL_ID'),
  clientId: clientIds,
};
