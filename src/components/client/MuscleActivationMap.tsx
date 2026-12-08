import React, { useMemo } from 'react';

type MuscleZoneId =
  | 'chest'
  | 'front_delts'
  | 'rear_delts'
  | 'biceps'
  | 'triceps'
  | 'forearms'
  | 'abs'
  | 'quads'
  | 'traps_upper_back'
  | 'lats_mid_back'
  | 'lower_back'
  | 'glutes'
  | 'hamstrings'
  | 'calves';

interface MuscleActivationMapProps {
  primaryMuscle?: string;
  muscleGroup?: string;
  targetMuscles?: string[];
  secondaryMuscleList?: string[];
  secondaryMusclesText?: string;
}

function mapMuscleTextToZones(text: string): MuscleZoneId[] {
  const s = text.trim().toLowerCase();
  if (!s) return [];
  const zones = new Set<MuscleZoneId>();

  if (s.includes('chest') || s.includes('pec')) zones.add('chest');
  if (s.includes('front delt') || s.includes('side delt') || s.includes('lateral delt') || s === 'shoulders' || s.includes('deltoid')) {
    zones.add('front_delts');
  }
  if (s.includes('rear delt') || s.includes('posterior delt') || s === 'shoulders') {
    zones.add('rear_delts');
  }
  if (s.includes('bicep') || s.includes('brachialis')) zones.add('biceps');
  if (s.includes('tricep')) zones.add('triceps');
  if (s.includes('forearm') || s.includes('grip') || s.includes('wrist') || s.includes('brachioradialis')) {
    zones.add('forearms');
  }
  if (s.includes('ab') || s.includes('core') || s.includes('oblique') || s.includes('transverse') || s.includes('rectus')) {
    zones.add('abs');
  }
  if (s.includes('quad') || s.includes('vastus') || s.includes('rectus femoris') || s.includes('hip flexor')) {
    zones.add('quads');
  }
  if (s.includes('upper back') || s.includes('trap') || s.includes('rhomboid') || s.includes('scapular') || s.includes('thoracic')) {
    zones.add('traps_upper_back');
  }
  if (s.includes('lat') || s.includes('mid back') || s === 'back') {
    zones.add('lats_mid_back');
  }
  if (s.includes('lower back') || s.includes('erector') || s.includes('spinal')) {
    zones.add('lower_back');
  }
  if (s.includes('glute') || s.includes('abductor') || s.includes('hip')) {
    zones.add('glutes');
  }
  if (s.includes('hamstring') || s.includes('posterior chain')) {
    zones.add('hamstrings');
  }
  if (s.includes('calv') || s.includes('calf') || s.includes('gastroc') || s.includes('soleus')) {
    zones.add('calves');
  }
  if (s === 'arms') {
    zones.add('biceps');
    zones.add('triceps');
  }
  if (s === 'legs') {
    zones.add('quads');
    zones.add('hamstrings');
    zones.add('glutes');
  }
  if (s.includes('full body') || s.includes('conditioning') || s.includes('cardio')) {
    zones.add('quads');
    zones.add('glutes');
    zones.add('abs');
    zones.add('front_delts');
    zones.add('lats_mid_back');
  }

  return Array.from(zones);
}

export const MuscleActivationMap: React.FC<MuscleActivationMapProps> = ({
  primaryMuscle,
  muscleGroup,
  targetMuscles = [],
  secondaryMuscleList = [],
  secondaryMusclesText = '',
}) => {
  const { primaryZones, secondaryZones, secondaryLabel } = useMemo(() => {
    const pSet = new Set<MuscleZoneId>();
    const sSet = new Set<MuscleZoneId>();

    const primarySources = [primaryMuscle || '', targetMuscles[0] || '', muscleGroup || ''].filter(Boolean);
    if (primarySources.length > 0) {
      mapMuscleTextToZones(primarySources[0]).forEach((z) => pSet.add(z));
    }
    if (pSet.size === 0 && muscleGroup) {
      mapMuscleTextToZones(muscleGroup).forEach((z) => pSet.add(z));
    }

    targetMuscles.slice(1).forEach((tm) => {
      mapMuscleTextToZones(tm).forEach((z) => {
        if (!pSet.has(z)) sSet.add(z);
      });
    });

    const parsedSecondary =
      secondaryMuscleList.length > 0
        ? secondaryMuscleList
        : secondaryMusclesText
            .split(/[,/·]/)
            .map((t) => t.trim())
            .filter(Boolean);

    parsedSecondary.forEach((sm) => {
      mapMuscleTextToZones(sm).forEach((z) => {
        if (!pSet.has(z)) sSet.add(z);
      });
    });

    return {
      primaryZones: pSet,
      secondaryZones: sSet,
      secondaryLabel: parsedSecondary.join(', ') || 'Stabilizers',
    };
  }, [primaryMuscle, muscleGroup, targetMuscles, secondaryMuscleList, secondaryMusclesText]);

  const zoneFill = (zone: MuscleZoneId) => {
    if (primaryZones.has(zone)) {
      return 'fill-[#7C9F1A] dark:fill-[#C6F24E] stroke-[#526B0E] dark:stroke-[#E5FF96]';
    }
    if (secondaryZones.has(zone)) {
      return 'fill-[#7C9F1A]/35 dark:fill-[#C6F24E]/35 stroke-[#7C9F1A]/75 dark:stroke-[#C6F24E]/75';
    }
    return 'fill-light-surface-raised dark:fill-dark-surface-raised stroke-light-border dark:stroke-dark-border';
  };

  return (
    <div className="w-full flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 items-center justify-items-center py-1">
        {/* Anterior View */}
        <div className="flex flex-col items-center gap-1">
          <svg
            viewBox="0 0 140 260"
            className="w-[126px] h-[220px]"
            role="img"
            aria-label="Anterior muscle activation map"
          >
            {/* Head & Neck */}
            <circle cx="70" cy="22" r="13" className="fill-light-surface-raised dark:fill-dark-surface-raised stroke-light-border dark:stroke-dark-border" strokeWidth="1.5" />
            <rect x="63" y="34" width="14" height="10" rx="3" className="fill-light-surface-raised dark:fill-dark-surface-raised stroke-light-border dark:stroke-dark-border" strokeWidth="1.2" />

            {/* Front Delts */}
            <ellipse cx="42" cy="56" rx="11" ry="12" strokeWidth="1.5" className={zoneFill('front_delts')} />
            <ellipse cx="98" cy="56" rx="11" ry="12" strokeWidth="1.5" className={zoneFill('front_delts')} />

            {/* Chest */}
            <path d="M49 47 Q70 44 91 47 L89 72 Q70 76 51 72 Z" strokeWidth="1.5" className={zoneFill('chest')} />

            {/* Abs / Core */}
            <rect x="53" y="75" width="34" height="48" rx="6" strokeWidth="1.5" className={zoneFill('abs')} />
            <line x1="70" y1="77" x2="70" y2="120" className="stroke-light-border/60 dark:stroke-dark-border/60" strokeWidth="1" />
            <line x1="56" y1="90" x2="84" y2="90" className="stroke-light-border/60 dark:stroke-dark-border/60" strokeWidth="1" />
            <line x1="56" y1="105" x2="84" y2="105" className="stroke-light-border/60 dark:stroke-dark-border/60" strokeWidth="1" />

            {/* Biceps */}
            <rect x="27" y="68" width="13" height="32" rx="6" strokeWidth="1.5" className={zoneFill('biceps')} />
            <rect x="100" y="68" width="13" height="32" rx="6" strokeWidth="1.5" className={zoneFill('biceps')} />

            {/* Forearms */}
            <rect x="23" y="102" width="11" height="34" rx="5" strokeWidth="1.5" className={zoneFill('forearms')} />
            <rect x="106" y="102" width="11" height="34" rx="5" strokeWidth="1.5" className={zoneFill('forearms')} />

            {/* Quads */}
            <path d="M51 128 L68 128 L66 184 L48 184 Z" strokeWidth="1.5" className={zoneFill('quads')} />
            <path d="M72 128 L89 128 L92 184 L74 184 Z" strokeWidth="1.5" className={zoneFill('quads')} />

            {/* Lower legs / Calves */}
            <rect x="50" y="188" width="14" height="48" rx="6" strokeWidth="1.5" className={zoneFill('calves')} />
            <rect x="76" y="188" width="14" height="48" rx="6" strokeWidth="1.5" className={zoneFill('calves')} />
          </svg>
          <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-medium">
            Front
          </span>
        </div>

        {/* Posterior View */}
        <div className="flex flex-col items-center gap-1">
          <svg
            viewBox="0 0 140 260"
            className="w-[126px] h-[220px]"
            role="img"
            aria-label="Posterior muscle activation map"
          >
            {/* Head */}
            <circle cx="70" cy="22" r="13" className="fill-light-surface-raised dark:fill-dark-surface-raised stroke-light-border dark:stroke-dark-border" strokeWidth="1.5" />

            {/* Traps & Upper Back */}
            <path d="M54 38 L70 34 L86 38 L92 58 L70 64 L48 58 Z" strokeWidth="1.5" className={zoneFill('traps_upper_back')} />

            {/* Rear Delts */}
            <ellipse cx="40" cy="56" rx="10" ry="11" strokeWidth="1.5" className={zoneFill('rear_delts')} />
            <ellipse cx="100" cy="56" rx="10" ry="11" strokeWidth="1.5" className={zoneFill('rear_delts')} />

            {/* Lats & Mid Back */}
            <path d="M48 60 L92 60 L84 96 L56 96 Z" strokeWidth="1.5" className={zoneFill('lats_mid_back')} />

            {/* Lower Back */}
            <rect x="56" y="98" width="28" height="22" rx="4" strokeWidth="1.5" className={zoneFill('lower_back')} />

            {/* Triceps */}
            <rect x="27" y="68" width="13" height="32" rx="6" strokeWidth="1.5" className={zoneFill('triceps')} />
            <rect x="100" y="68" width="13" height="32" rx="6" strokeWidth="1.5" className={zoneFill('triceps')} />

            {/* Forearms */}
            <rect x="23" y="102" width="11" height="34" rx="5" strokeWidth="1.5" className={zoneFill('forearms')} />
            <rect x="106" y="102" width="11" height="34" rx="5" strokeWidth="1.5" className={zoneFill('forearms')} />

            {/* Glutes */}
            <ellipse cx="60" cy="133" rx="12" ry="13" strokeWidth="1.5" className={zoneFill('glutes')} />
            <ellipse cx="80" cy="133" rx="12" ry="13" strokeWidth="1.5" className={zoneFill('glutes')} />

            {/* Hamstrings */}
            <rect x="49" y="148" width="17" height="38" rx="6" strokeWidth="1.5" className={zoneFill('hamstrings')} />
            <rect x="74" y="148" width="17" height="38" rx="6" strokeWidth="1.5" className={zoneFill('hamstrings')} />

            {/* Calves */}
            <ellipse cx="57" cy="208" rx="8" ry="20" strokeWidth="1.5" className={zoneFill('calves')} />
            <ellipse cx="83" cy="208" rx="8" ry="20" strokeWidth="1.5" className={zoneFill('calves')} />
          </svg>
          <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-medium">
            Back
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 text-label-sm">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-xs bg-[#7C9F1A] dark:bg-[#C6F24E] inline-block" />
          <span className="font-medium">Primary: {primaryMuscle || targetMuscles[0] || muscleGroup || 'Target'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-light-text-secondary dark:text-dark-text-secondary">
          <span className="w-3 h-3 rounded-xs bg-[#7C9F1A]/35 dark:bg-[#C6F24E]/35 border border-[#7C9F1A]/75 dark:border-[#C6F24E]/75 inline-block" />
          <span>Secondary: {secondaryLabel}</span>
        </span>
      </div>
    </div>
  );
};
