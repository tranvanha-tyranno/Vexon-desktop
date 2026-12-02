import React, { useMemo } from 'react';
import { useReducedMotion } from 'motion/react';
import { useOptionalThemeSystem } from '@/contexts/useThemeSystem';
import { useI18n } from '@/lib/i18n';
import { useWaitingPhase } from '@/hooks/useDurationTicker';
import { OPEN_CHAMBER_LOGO_ART as ART } from './openChamberLogoArt';

interface OpenChamberLogoProps {
  className?: string;
  width?: number;
  height?: number;
  isAnimated?: boolean;
  variant?: 'default' | 'splash';
}

export const OpenChamberLogo: React.FC<OpenChamberLogoProps> = ({
  className = '',
  width = 70,
  height = 70,
  isAnimated = false,
  variant = 'default',
}) => {
  const { t } = useI18n();
  const themeContext = useOptionalThemeSystem();
  const reducedMotion = useReducedMotion();
  const animated = isAnimated && !reducedMotion;
  const phase = useWaitingPhase(animated, 2);

  const color = useMemo(() => {
    if (variant === 'splash') {
      return 'var(--splash-stroke, var(--surface-foreground))';
    }
    if (themeContext) {
      return themeContext.currentTheme.colors.surface.foreground;
    }
    if (typeof window !== 'undefined') {
      const fromVars = getComputedStyle(document.documentElement).getPropertyValue('--splash-stroke').trim();
      if (fromVars) {
        return fromVars;
      }
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'white' : 'black';
    }
    return 'white';
  }, [themeContext, variant]);

  const fillOpacity = animated
    ? (phase === 0 ? ART.tierLit[0] : ART.tierRest[0])
    : ART.tierOpacity[0];

  return (
    <svg
      width={width}
      height={height}
      viewBox="-50 -50 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={t('openChamberLogo.aria.logo')}
    >
      <path
        d={ART.combinedPath}
        fill={color}
        fillRule="evenodd"
        fillOpacity={fillOpacity}
        style={animated ? { transition: 'fill-opacity 400ms ease-in-out' } : undefined}
      />
    </svg>
  );
};
