import React from 'react';

interface SkeletonCardProps {
  aspectRatio?: 'portrait' | 'landscape';
}

const ShimmerSweep = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/[0.07] to-transparent motion-reduce:hidden"
  />
);

export const SkeletonCard = ({ aspectRatio = 'portrait' }: SkeletonCardProps) => {
  return (
    <div className="group">
      <div
        className={`relative overflow-hidden rounded-xl border border-white/[0.07] bg-[#131320] ${
          aspectRatio === 'portrait' ? 'aspect-[2/3]' : 'aspect-[16/10]'
        }`}
      >
        <ShimmerSweep />
        <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/75 via-black/30 to-transparent">
          <div className="h-3.5 w-4/5 rounded-full bg-white/10 mb-2" />
          <div className="flex items-center justify-between">
            <div className="h-2.5 w-16 rounded-full bg-white/[0.07]" />
            <div className="h-2.5 w-8 rounded-full bg-white/[0.07]" />
          </div>
        </div>
      </div>
    </div>
  );
};

export const CategorySkeleton = () => {
  return (
    <div className="py-6 md:py-8">
      <div className="container mx-auto px-4 md:px-6">
        <div className="flex items-center justify-between mb-4">
          <div className="h-6 w-44 rounded-lg bg-white/[0.08]" />
          <div className="h-4 w-16 rounded-full bg-white/[0.06]" />
        </div>

        <div className="flex gap-3 sm:gap-4 overflow-hidden">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex-shrink-0 w-[180px] sm:w-[220px] md:w-[248px]">
              <SkeletonCard aspectRatio="landscape" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const GridSkeleton = () => {
  return (
    <section className="py-4 sm:py-6 md:py-8">
      <div className="container mx-auto px-4 md:px-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-5">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    </section>
  );
};

export const HeroSkeleton = () => {
  return (
    <section className="relative w-full h-[62vh] sm:h-[68vh] md:h-[76vh] max-h-[760px] overflow-hidden bg-[#0b0b13]">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(139,92,246,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(14,165,233,0.1),transparent_55%)]"
      />
      <ShimmerSweep />
      <div className="relative z-10 h-full flex flex-col justify-end">
        <div className="container mx-auto px-4 md:px-6 pb-12 sm:pb-16">
          <div className="max-w-2xl rounded-2xl border border-white/10 bg-white/[0.03] backdrop-blur-md p-5 sm:p-7">
            <div className="h-6 w-36 rounded-full bg-white/10 mb-4" />
            <div className="h-9 sm:h-11 w-4/5 rounded-lg bg-white/10 mb-3" />
            <div className="h-4 w-full rounded-full bg-white/[0.07] mb-2" />
            <div className="h-4 w-2/3 rounded-full bg-white/[0.07] mb-6" />
            <div className="flex gap-3">
              <div className="h-10 sm:h-11 w-32 rounded-full bg-anime-purple/30" />
              <div className="h-10 sm:h-11 w-28 rounded-full bg-white/10" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
