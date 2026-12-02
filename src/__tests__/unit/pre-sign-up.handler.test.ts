import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { createPreSignUpHandler } from '../../lambdas/pre-sign-up/handler';

function makeEvent(
  overrides: Partial<PreSignUpTriggerEvent> = {},
  attrs = {},
): PreSignUpTriggerEvent {
  return {
    version: '1',
    region: 'ca-central-1',
    userPoolId: 'ca-central-1_EXAMPLE',
    userName: 'Google_111222333',
    triggerSource: 'PreSignUp_ExternalProvider',
    callerContext: { awsSdkVersion: 'x', clientId: 'client' },
    request: { userAttributes: { email: 'a@example.com', email_verified: 'true', ...attrs } },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
    ...overrides,
  } as PreSignUpTriggerEvent;
}

const nativeUser = (extra = {}) => ({
  Username: 'native-username',
  UserStatus: 'CONFIRMED',
  Attributes: [{ Name: 'email_verified', Value: 'true' }],
  ...extra,
});

describe('pre-sign-up handler', () => {
  let send: ReturnType<typeof vi.fn>;
  const handler = () => createPreSignUpHandler({ send } as any);
  const linkCalls = () =>
    send.mock.calls.filter(([cmd]) => cmd.constructor.name === 'AdminLinkProviderForUserCommand');

  beforeEach(() => {
    send = vi.fn().mockResolvedValue({ Users: [nativeUser()] });
  });

  it('links a verified Google identity to the matching verified local profile', async () => {
    const event = makeEvent();
    const result = await handler()(event);

    expect(result).toBe(event);
    expect(linkCalls()).toHaveLength(1);
    expect(linkCalls()[0][0].input).toEqual({
      UserPoolId: 'ca-central-1_EXAMPLE',
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: 'native-username' },
      SourceUser: {
        ProviderName: 'Google',
        ProviderAttributeName: 'Cognito_Subject',
        ProviderAttributeValue: '111222333',
      },
    });
  });

  it('does nothing for other trigger sources', async () => {
    await handler()(makeEvent({ triggerSource: 'PreSignUp_SignUp' }));
    expect(send).not.toHaveBeenCalled();
  });

  it('does not link providers outside the allowlist', async () => {
    await handler()(makeEvent({ userName: 'Facebook_999' }));
    expect(send).not.toHaveBeenCalled();
  });

  it('does not link when the provider email is not verified', async () => {
    await handler()(makeEvent({}, { email_verified: 'false' }));
    expect(send).not.toHaveBeenCalled();
  });

  it('does not link when no local profile has that email', async () => {
    send.mockResolvedValue({ Users: [] });
    await handler()(makeEvent());
    expect(linkCalls()).toHaveLength(0);
  });

  it('does not link to a local profile whose email is unverified (pre-registration takeover)', async () => {
    send.mockResolvedValue({
      Users: [nativeUser({ Attributes: [{ Name: 'email_verified', Value: 'false' }] })],
    });
    await handler()(makeEvent());
    expect(linkCalls()).toHaveLength(0);
  });

  it('ignores federated and unconfirmed profiles', async () => {
    send.mockResolvedValue({
      Users: [
        nativeUser({ UserStatus: 'EXTERNAL_PROVIDER' }),
        nativeUser({ UserStatus: 'UNCONFIRMED' }),
      ],
    });
    await handler()(makeEvent());
    expect(linkCalls()).toHaveLength(0);
  });

  it('fails closed when more than one local profile matches', async () => {
    send.mockResolvedValue({ Users: [nativeUser(), nativeUser({ Username: 'other' })] });
    await handler()(makeEvent());
    expect(linkCalls()).toHaveLength(0);
  });

  it('escapes quotes in the email before building the ListUsers filter', async () => {
    await handler()(makeEvent({}, { email: 'a"b@example.com' }));
    expect(send.mock.calls[0][0].input.Filter).toBe('email = "a\\"b@example.com"');
  });

  it('lets errors propagate so a failed link blocks sign-in instead of creating a duplicate', async () => {
    send.mockResolvedValueOnce({ Users: [nativeUser()] }).mockRejectedValueOnce(new Error('boom'));
    await expect(handler()(makeEvent())).rejects.toThrow('boom');
  });
});
