import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Play, ChevronRight, Pause, Star } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTrendingAnime, usePopularAnime, useSeasonalAnime } from '../hooks/useAnimeData';
import { AnimeData } from '../services/animeService';
import { HeroSkeleton } from './LoadingSkeletons';
import { handleImageLoadError, reportContentBlocked } from '@/lib/mediaFallback';

const HeroSection = () => {
  const {
    data: trendingAnime = [],
    isLoading: trendingLoading,
    refetch: refetchTrending,
  } = useTrendingAnime();
  const {
    data: popularAnime = [],
    isLoading: popularLoading,
    refetch: refetchPopular,
  } = usePopularAnime();
  const {
    data: seasonalAnime = [],
    isLoading: seasonalLoading,
    refetch: refetchSeasonal,
  } = useSeasonalAnime();
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const slideInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const navigate = useNavigate();

  const slides = React.useMemo((): AnimeData[] => {
    const picked: AnimeData[] = [];
    const seenIds = new Set<number>();

    const addUnique = (pool: AnimeData[], count: number) => {
      let added = 0;
      for (const anime of pool) {
        if (added >= count) break;
        if (seenIds.has(anime.id)) continue;
        picked.push(anime);
        seenIds.add(anime.id);
        added++;
      }
    };

    addUnique(trendingAnime, 3);
    addUnique(popularAnime, 3);
    addUnique(seasonalAnime, 2);

    const fillRemaining = (pool: AnimeData[]) => {
      if (picked.length >= 8) return;
      addUnique(pool, 8 - picked.length);
    };

    fillRemaining(seasonalAnime);
    fillRemaining(popularAnime);
    fillRemaining(trendingAnime);

    return picked;
  }, [trendingAnime, popularAnime, seasonalAnime]);

  const slideCount = slides.length;

  const startSlideTimer = useCallback(() => {
    if (slideInterval.current) {
      clearInterval(slideInterval.current);
    }
    if (slideCount <= 1) return;

    slideInterval.current = setInterval(() => {
      if (!isPaused) {
        setCurrentSlide((prev) => (prev + 1) % slideCount);
      }
    }, 6500);
  }, [isPaused, slideCount]);

  useEffect(() => {
    startSlideTimer();
    return () => {
      if (slideInterval.current) {
        clearInterval(slideInterval.current);
      }
    };
  }, [startSlideTimer]);

  const handleSlideChange = (index: number) => {
    setCurrentSlide(index);
    startSlideTimer();
  };

  const togglePause = () => {
    setIsPaused((prev) => !prev);
  };

  const isAnyLoading = trendingLoading || popularLoading || seasonalLoading;

  useEffect(() => {
    if (!isAnyLoading && slides.length === 0) {
      reportContentBlocked('catalog');
    }
  }, [isAnyLoading, slides.length]);

  if (isAnyLoading && slides.length === 0) {
    return <HeroSkeleton />;
  }

  if (slides.length === 0) {
    return (
      <section className="relative w-full min-h-[380px] sm:min-h-[440px] flex items-center justify-center overflow-hidden bg-[#090910] pt-24 pb-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(139,92,246,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(14,165,233,0.12),transparent_55%)]"
        />
        <div className="relative z-10 max-w-xl mx-auto px-6 text-center space-y-4">
          <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight">
            Featured anime is taking a moment to load
          </h1>
          <p className="text-sm sm:text-base text-white/70">
            Our catalog backend may be waking up. Tap retry or explore the anime catalog directly.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                refetchTrending();
                refetchPopular();
                refetchSeasonal();
              }}
              className="inline-flex items-center px-5 py-2.5 bg-anime-purple text-white text-sm font-semibold rounded-full hover:bg-anime-purple/90 transition-colors"
            >
              Retry Loading
            </button>
            <button
              type="button"
              onClick={() => navigate('/anime')}
              className="inline-flex items-center px-5 py-2.5 bg-white/10 border border-white/15 text-white text-sm font-medium rounded-full hover:bg-white/15 transition-colors"
            >
              Browse Catalog <ChevronRight className="h-4 w-4 ml-1" />
            </button>
          </div>
        </div>
      </section>
    );
  }

  const activeIndex = currentSlide % slides.length;
  const activeSlide = slides[activeIndex];

  return (
    <section className="relative w-full h-[62vh] sm:h-[68vh] md:h-[76vh] max-h-[760px] overflow-hidden bg-[#090910]">
      {/* Lightweight CSS ambient aura (replaces WebGL Liquid canvas for mobile/laptop stability) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_at_top_left,rgba(139,92,246,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(14,165,233,0.12),transparent_55%)]"
      />

      {/* Background Image Slider */}
      <div className="absolute inset-0 z-0">
        {slides.map((slide, index) => {
          const isCurrent = index === activeIndex;
          const isNext = index === (activeIndex + 1) % slides.length;
          if (!isCurrent && !isNext) return null;

          return (
            <div
              key={slide.id}
              className={`absolute inset-0 transition-opacity duration-500 ease-out ${
                isCurrent ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <img
                src={slide.image}
                alt={slide.title}
                fetchPriority={isCurrent ? 'high' : 'low'}
                loading={isCurrent ? 'eager' : 'lazy'}
                decoding="async"
                onError={(e) => handleImageLoadError(e.currentTarget, slide.image)}
                className="w-full h-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#0D0D15] via-[#0D0D15]/55 to-black/30"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-r from-[#0D0D15]/95 via-[#0D0D15]/55 to-transparent"
              />
            </div>
          );
        })}
      </div>

      {/* Hero Foreground Content */}
      <div className="relative z-10 h-full flex flex-col justify-end">
        <div className="container mx-auto px-4 md:px-6 pb-12 sm:pb-16">
          <div className="max-w-2xl rounded-2xl border border-white/10 bg-black/35 backdrop-blur-md p-5 sm:p-7 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
            <div className="inline-flex flex-wrap items-center gap-2 bg-white/[0.08] border border-white/10 px-3 py-1 rounded-full mb-3.5">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-yellow-300">
                <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />
                {activeSlide.rating}
              </span>
              <span className="h-3 w-px bg-white/20" aria-hidden="true" />
              <span className="text-xs font-medium text-white/90 truncate max-w-[200px] sm:max-w-xs">
                {activeSlide.category}
              </span>
              {activeSlide.year && activeSlide.year !== 'Unknown' && (
                <>
                  <span className="h-3 w-px bg-white/20 hidden sm:inline-block" aria-hidden="true" />
                  <span className="text-xs text-white/65 hidden sm:inline">{activeSlide.year}</span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-white mb-2.5 leading-[1.12] line-clamp-2">
              {activeSlide.title}
            </h1>

            <p className="text-white/75 text-xs sm:text-sm md:text-[15px] leading-relaxed mb-5 line-clamp-2 max-w-xl">
              {activeSlide.synopsis || 'Stream high-definition episodes seamlessly on NyAnime.'}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="inline-flex items-center px-5 sm:px-6 py-2.5 bg-anime-purple text-white text-sm font-semibold rounded-full hover:bg-anime-purple/90 active:scale-[0.97] transition-[transform,background-color] duration-150 shadow-[0_8px_24px_rgba(139,92,246,0.35)]"
                onClick={() => navigate(`/anime/${activeSlide.id}`)}
              >
                <Play className="h-4 w-4 mr-1.5 fill-current" /> Watch Now
              </button>
              <button
                type="button"
                className="inline-flex items-center px-5 sm:px-6 py-2.5 bg-white/10 backdrop-blur-sm border border-white/15 text-white text-sm font-medium rounded-full hover:bg-white/15 active:scale-[0.97] transition-[transform,background-color] duration-150"
                onClick={() => navigate(`/anime/${activeSlide.id}`)}
              >
                More Info <ChevronRight className="h-4 w-4 ml-1" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Slide Controls */}
      <div className="absolute bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
        <button
          type="button"
          aria-label={isPaused ? 'Resume slideshow' : 'Pause slideshow'}
          onClick={togglePause}
          className="p-2 rounded-full bg-black/40 border border-white/10 backdrop-blur-sm hover:bg-black/60 text-white transition-colors"
        >
          {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
        </button>
        {slides.map((slide, index) => (
          <button
            key={slide.id}
            type="button"
            aria-label={`Show slide ${index + 1}`}
            onClick={() => handleSlideChange(index)}
            className={`h-1.5 rounded-full transition-[width,background-color] duration-300 ${
              index === activeIndex ? 'w-8 bg-anime-purple' : 'w-3 bg-white/30 hover:bg-white/50'
            }`}
          />
        ))}
      </div>
    </section>
  );
};

export default HeroSection;
