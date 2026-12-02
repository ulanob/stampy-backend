import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminLinkProviderForUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreSignUpTriggerEvent } from 'aws-lambda';

// Linking lets a federated login sign in as an existing profile, so only providers that
// reliably assert a verified email belong here.
const LINKABLE_PROVIDERS = ['Google'];

type CognitoClient = Pick<CognitoIdentityProviderClient, 'send'>;

// federated usernames look like "Google_1234567890"
function parseFederatedUserName(userName: string) {
  const i = userName.indexOf('_');
  return { providerName: userName.slice(0, i), providerUserId: userName.slice(i + 1) };
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function createPreSignUpHandler(client: CognitoClient) {
  return async (event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> => {
    if (event.triggerSource !== 'PreSignUp_ExternalProvider') return event;

    const { providerName, providerUserId } = parseFederatedUserName(event.userName);
    const { email, email_verified } = event.request.userAttributes;

    if (
      !LINKABLE_PROVIDERS.includes(providerName) ||
      !providerUserId ||
      !email ||
      email_verified !== 'true'
    ) {
      return event; // not linkable: Cognito creates a separate federated profile as usual
    }

    const { Users = [] } = await client.send(
      new ListUsersCommand({
        UserPoolId: event.userPoolId,
        Filter: `email = "${escapeFilterValue(email)}"`,
        Limit: 10,
      }),
    );

    // only confirmed local (email/password) profiles whose own email is verified
    const candidates = Users.filter(
      (u) =>
        u.UserStatus === 'CONFIRMED' &&
        u.Attributes?.some((a) => a.Name === 'email_verified' && a.Value === 'true'),
    );

    // zero: nothing to link to. More than one: ambiguous, so fail closed and don't guess.
    if (candidates.length !== 1 || !candidates[0].Username) return event;

    await client.send(
      new AdminLinkProviderForUserCommand({
        UserPoolId: event.userPoolId,
        DestinationUser: {
          ProviderName: 'Cognito',
          ProviderAttributeValue: candidates[0].Username,
        },
        SourceUser: {
          ProviderName: providerName,
          ProviderAttributeName: 'Cognito_Subject',
          ProviderAttributeValue: providerUserId,
        },
      }),
    );

    return event;
  };
}

export const handler = createPreSignUpHandler(new CognitoIdentityProviderClient({}));
