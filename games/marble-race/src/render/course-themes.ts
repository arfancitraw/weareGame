import {
  ARENA_THEME_IDS,
  type ArenaThemeId,
} from '../../../../packages/sdk-wearetik/src/types.js';

export interface CourseVisualTheme {
  readonly id: ArenaThemeId;
  readonly displayName: string;
  readonly badgeLabel: string;
  readonly bgTop: string;
  readonly bgBottom: string;
  readonly parallaxGrid: string;
  readonly laneFill: string;
  readonly laneEdge: string;
  readonly wallStroke: string;
  readonly wallGlow: string;
  readonly pegFill: string;
  readonly pegStroke: string;
  readonly bumperFill: string;
  readonly bumperGlow: string;
  readonly spinnerFill: string;
  readonly spinnerAccent: string;
  readonly boostPadFill: string;
  readonly boostPadArrow: string;
  readonly finishPrimary: string;
  readonly finishSecondary: string;
  readonly hudPanelBg: string;
  readonly hudBorder: string;
  readonly hudAccent: string;
  readonly hudText: string;
  readonly hudMuted: string;
}

export const COURSE_VISUAL_THEMES: Record<ArenaThemeId, CourseVisualTheme> = {
  default: {
    id: 'default',
    displayName: 'Neon Circuit',
    badgeLabel: 'NEON CIRCUIT',
    bgTop: '#0B1220',
    bgBottom: '#131C31',
    parallaxGrid: 'rgba(56,189,248,0.14)',
    laneFill: '#0F172A',
    laneEdge: 'rgba(148,163,184,0.28)',
    wallStroke: '#475569',
    wallGlow: 'rgba(56,189,248,0.55)',
    pegFill: '#94A3B8',
    pegStroke: '#E2E8F0',
    bumperFill: '#0EA5E9',
    bumperGlow: 'rgba(56,189,248,0.65)',
    spinnerFill: '#334155',
    spinnerAccent: '#38BDF8',
    boostPadFill: 'rgba(14,165,233,0.28)',
    boostPadArrow: '#7DD3FC',
    finishPrimary: '#F8FAFC',
    finishSecondary: '#0F172A',
    hudPanelBg: 'rgba(11,18,32,0.88)',
    hudBorder: 'rgba(56,189,248,0.35)',
    hudAccent: '#38BDF8',
    hudText: '#F8FAFC',
    hudMuted: '#94A3B8',
  },
  ice: {
    id: 'ice',
    displayName: 'Glacier Chute',
    badgeLabel: 'GLACIER CHUTE',
    bgTop: '#081C2E',
    bgBottom: '#123853',
    parallaxGrid: 'rgba(186,230,253,0.18)',
    laneFill: '#0C2438',
    laneEdge: 'rgba(125,211,252,0.36)',
    wallStroke: '#7DD3FC',
    wallGlow: 'rgba(186,230,253,0.62)',
    pegFill: '#BAE6FD',
    pegStroke: '#F0F9FF',
    bumperFill: '#38BDF8',
    bumperGlow: 'rgba(186,230,253,0.72)',
    spinnerFill: '#1E3A5F',
    spinnerAccent: '#BAE6FD',
    boostPadFill: 'rgba(125,211,252,0.26)',
    boostPadArrow: '#E0F2FE',
    finishPrimary: '#F0F9FF',
    finishSecondary: '#0C2438',
    hudPanelBg: 'rgba(8,28,46,0.88)',
    hudBorder: 'rgba(125,211,252,0.42)',
    hudAccent: '#7DD3FC',
    hudText: '#F0F9FF',
    hudMuted: '#93C5FD',
  },
  lava: {
    id: 'lava',
    displayName: 'Magma Foundry',
    badgeLabel: 'MAGMA FOUNDRY',
    bgTop: '#1A0B08',
    bgBottom: '#3B1510',
    parallaxGrid: 'rgba(251,146,60,0.16)',
    laneFill: '#24100D',
    laneEdge: 'rgba(249,115,22,0.35)',
    wallStroke: '#9A3412',
    wallGlow: 'rgba(251,146,60,0.68)',
    pegFill: '#C2410C',
    pegStroke: '#FDBA74',
    bumperFill: '#F97316',
    bumperGlow: 'rgba(251,146,60,0.78)',
    spinnerFill: '#431407',
    spinnerAccent: '#FB923C',
    boostPadFill: 'rgba(249,115,22,0.30)',
    boostPadArrow: '#FED7AA',
    finishPrimary: '#FFF7ED',
    finishSecondary: '#2B1410',
    hudPanelBg: 'rgba(26,11,8,0.9)',
    hudBorder: 'rgba(249,115,22,0.45)',
    hudAccent: '#F97316',
    hudText: '#FFF7ED',
    hudMuted: '#FDBA74',
  },
  gravity: {
    id: 'gravity',
    displayName: 'Zero-G Void',
    badgeLabel: 'ZERO-G VOID',
    bgTop: '#070514',
    bgBottom: '#1C1438',
    parallaxGrid: 'rgba(167,139,250,0.18)',
    laneFill: '#0D0B1E',
    laneEdge: 'rgba(192,132,252,0.34)',
    wallStroke: '#6D28D9',
    wallGlow: 'rgba(167,139,250,0.68)',
    pegFill: '#8B5CF6',
    pegStroke: '#DDD6FE',
    bumperFill: '#A855F7',
    bumperGlow: 'rgba(216,180,254,0.74)',
    spinnerFill: '#2E1065',
    spinnerAccent: '#C084FC',
    boostPadFill: 'rgba(168,85,247,0.30)',
    boostPadArrow: '#E9D5FF',
    finishPrimary: '#F5F3FF',
    finishSecondary: '#1E1B4B',
    hudPanelBg: 'rgba(7,5,20,0.9)',
    hudBorder: 'rgba(168,85,247,0.44)',
    hudAccent: '#A855F7',
    hudText: '#F5F3FF',
    hudMuted: '#C4B5FD',
  },
  storm: {
    id: 'storm',
    displayName: 'Thunder Spire',
    badgeLabel: 'THUNDER SPIRE',
    bgTop: '#060E1A',
    bgBottom: '#132B3A',
    parallaxGrid: 'rgba(250,204,21,0.15)',
    laneFill: '#0A1424',
    laneEdge: 'rgba(56,189,248,0.32)',
    wallStroke: '#334155',
    wallGlow: 'rgba(250,204,21,0.62)',
    pegFill: '#64748B',
    pegStroke: '#FEF08A',
    bumperFill: '#EAB308',
    bumperGlow: 'rgba(250,204,21,0.76)',
    spinnerFill: '#1E293B',
    spinnerAccent: '#FACC15',
    boostPadFill: 'rgba(234,179,8,0.28)',
    boostPadArrow: '#FEF08A',
    finishPrimary: '#F8FAFC',
    finishSecondary: '#0F172A',
    hudPanelBg: 'rgba(6,14,26,0.9)',
    hudBorder: 'rgba(234,179,8,0.42)',
    hudAccent: '#EAB308',
    hudText: '#F8FAFC',
    hudMuted: '#CBD5E1',
  },
};

export function getCourseVisualTheme(themeId?: string): CourseVisualTheme {
  if (themeId && themeId in COURSE_VISUAL_THEMES) {
    return COURSE_VISUAL_THEMES[themeId as ArenaThemeId];
  }
  return COURSE_VISUAL_THEMES.default;
}

export function listCourseThemes(): readonly CourseVisualTheme[] {
  return ARENA_THEME_IDS.map((id) => COURSE_VISUAL_THEMES[id]);
}
