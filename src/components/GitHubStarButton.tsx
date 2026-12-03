import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';

const GITHUB_REPO = 'AnjishnuSengupta/nyanime';
const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
const GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_REPO}`;
const STORAGE_KEY = 'nyanime:github-stars:v1';

interface CachedStars {
  count: number;
  updatedAt: number;
}

const readCachedStars = (): number | undefined => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<CachedStars>;
    if (typeof parsed.count === 'number' && Number.isFinite(parsed.count) && parsed.count >= 0) {
      return parsed.count;
    }
  } catch {
    // Ignore malformed or blocked storage
  }
  return undefined;
};

const writeCachedStars = (count: number) => {
  try {
    const payload: CachedStars = { count, updatedAt: Date.now() };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota or private mode storage errors
  }
};

const fetchRepoStars = async (signal?: AbortSignal): Promise<number> => {
  const res = await fetch(GITHUB_API_URL, {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });

  if (!res.ok) {
    throw new Error(`GitHub API returned ${res.status}`);
  }

  const data = (await res.json()) as { stargazers_count?: unknown };
  if (typeof data.stargazers_count !== 'number' || !Number.isFinite(data.stargazers_count)) {
    throw new Error('Invalid stargazers_count payload');
  }

  writeCachedStars(data.stargazers_count);
  return data.stargazers_count;
};

const formatStarCount = (count: number): string => {
  if (count >= 1000) {
    const compact = (count / 1000).toFixed(count >= 10000 ? 0 : 1);
    return `${compact.replace(/\.0$/, '')}k`;
  }
  return String(count);
};

/**
 * Compact glassmorphism GitHub star pill for the global navbar.
 * Polls GitHub's repository API and refreshes on window focus so star counts stay current.
 */
const GitHubStarButton = () => {
  const gradId = useId();

  const { data: stars } = useQuery({
    queryKey: ['github-stars', GITHUB_REPO],
    queryFn: ({ signal }) => fetchRepoStars(signal),
    initialData: readCachedStars,
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const displayCount = typeof stars === 'number' ? formatStarCount(stars) : null;
  const ariaLabel =
    typeof stars === 'number'
      ? `Star NyAnime on GitHub (${stars} stars)`
      : 'Star NyAnime on GitHub';

  return (
    <a
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ariaLabel}
      title="Star NyAnime on GitHub"
      className="gh-star-pill shrink-0 inline-flex items-center gap-1.5 sm:gap-2 h-8 px-2.5 sm:px-3 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_4px_16px_rgba(0,0,0,0.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-anime-purple/70"
    >
      {/* Dark GitHub mark badge */}
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#09090f] ring-1 ring-white/15 shadow-inner">
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          className="h-3.5 w-3.5 text-white/90"
        >
          <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
        </svg>
      </span>

      <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />

      {/* Holo outline star + live count */}
      <span className="inline-flex items-center gap-1">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="gh-holo-star h-3.5 w-3.5"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#67e8f9" />
              <stop offset="40%" stopColor="#c084fc" />
              <stop offset="75%" stopColor="#f472b6" />
              <stop offset="100%" stopColor="#fde047" />
            </linearGradient>
          </defs>
          <path
            d="M12 2.75l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 17.29l-5.7 3 1.09-6.35-4.61-4.49 6.37-.93L12 2.75z"
            stroke={`url(#${gradId})`}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-xs font-semibold text-white/90 tabular-nums leading-none min-w-[1.2ch] text-center">
          {displayCount ?? '—'}
        </span>
      </span>
    </a>
  );
};

export default GitHubStarButton;
