import { useSearchParams } from 'react-router-dom';

const FY_PATTERN = /^(19|20)\d\d$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "2024" → "FY 2024-25". */
export const fyText = (fy: string) => `FY ${fy}-${String(Number(fy) + 1).slice(-2)}`;

/**
 * The page-wide financial year and team, kept in the address (?fy=2024&team=<id>) so every part
 * of the dashboard (Overview, Spend, Asset insights) or the Store follows one choice, and a refresh
 * or shared link keeps it.
 */
export function useDashboardYear() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('fy') ?? '';
  const fy = FY_PATTERN.test(raw) ? raw : '';
  const rawTeam = params.get('team') ?? '';
  const team = UUID_PATTERN.test(rawTeam) ? rawTeam : '';
  const setParam = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const setFy = (value: string) => setParam('fy', value);
  const setTeam = (value: string) => setParam('team', value);
  /** `path` (a catalog link) narrowed to the chosen year and team. */
  const withYear = (path: string) => {
    if (!fy && !team) return path;
    const [base, query = ''] = path.split('?');
    const next = new URLSearchParams(query);
    if (fy) next.set('fy', fy);
    if (team && !next.has('owningTeamId')) next.set('owningTeamId', team);
    return `${base}?${next}`;
  };
  return { fy, setFy, team, setTeam, withYear };
}
