import { z } from 'zod';
import type { GitHubProfile } from '../accounts.ts';

export interface GitHubOAuth {
  authorizeUrl(state: string): string;
  fetchProfile(code: string): Promise<GitHubProfile>;
}

const tokenResponse = z.object({ access_token: z.string() });
const userResponse = z.object({
  id: z.number().int(),
  login: z.string(),
  name: z.string().nullable(),
  avatar_url: z.url().nullable(),
});

export function createGitHubOAuth(options: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): GitHubOAuth {
  return {
    authorizeUrl(state) {
      const url = new URL('https://github.com/login/oauth/authorize');
      url.searchParams.set('client_id', options.clientId);
      url.searchParams.set('redirect_uri', options.redirectUri);
      url.searchParams.set('state', state);
      // No scope: only public profile information is needed.
      return url.href;
    },

    async fetchProfile(code) {
      const signal = AbortSignal.timeout(10_000);
      const tokenReply = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: options.clientId,
          client_secret: options.clientSecret,
          redirect_uri: options.redirectUri,
          code,
        }),
        signal,
      });
      const { access_token } = tokenResponse.parse(await tokenReply.json());
      const userReply = await fetch('https://api.github.com/user', {
        headers: { authorization: `Bearer ${access_token}`, 'user-agent': 'syncboard' },
        signal,
      });
      const user = userResponse.parse(await userReply.json());
      return { id: user.id, name: user.name ?? user.login, avatarUrl: user.avatar_url };
    },
  };
}
