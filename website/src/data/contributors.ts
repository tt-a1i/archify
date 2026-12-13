// Card data is refreshed by maintainers with scripts/refresh-contributors.mjs;
// the build only reads the committed JSON and rejects malformed entries.
import data from './contributors.json';
import { validateContributors } from './contributor-card.mjs';

export interface ContributorPull { number: number; title: string; release: string; domain: string; date: string }
export interface Contributor {
  no: number; slug: string; id: string; login: string; prs: number; releases: number; since: string; firstMerged: string;
  domains: Record<string, number>; list: ContributorPull[];
}

const validated = validateContributors(data) as { repository: string; timeline: { start: string; end: string }; eras: { label: string; end: string }[]; author?: Contributor; people: Contributor[] };
export const repository = validated.repository;
export const timeline = validated.timeline;
export const eras = validated.eras;
export const people = validated.people;
/** The maintainer's No. 0000 card, shown on the homepage only. */
export const author = validated.author ?? null;
