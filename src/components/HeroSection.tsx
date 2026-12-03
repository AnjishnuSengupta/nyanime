
import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import { Play, ChevronRight, Pause } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTrendingAnime, usePopularAnime, useSeasonalAnime } from '../hooks/useAnimeData';
import { AnimeData } from '../services/animeService';

const Liquid = lazy(() =>
  import('@/components/canvasui/Liquid').then((m) => ({ default: m.Liquid }))
);
function useIsDesktopViewport(breakpointPx = 768): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= breakpointPx
  );

  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${breakpointPx}px)`);
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [breakpointPx]);

  return isDesktop;
}

const HeroSection = () => {
  const isDesktop = useIsDesktopViewport();
  const [showLiquid, setShowLiquid] = useState(false);
  const { data: trendingAnime = [], isLoading: trendingLoading } = useTrendingAnime();
  const { data: popularAnime = [], isLoading: popularLoading } = usePopularAnime();
  const { data: seasonalAnime = [], isLoading: seasonalLoading } = useSeasonalAnime();
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const slideInterval = useRef<NodeJS.Timeout | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!isDesktop) return;
    const timer = window.setTimeout(() => setShowLiquid(true), 250);
    return () => window.clearTimeout(timer);
  }, [isDesktop]);

  const getFeatureSlides = (): AnimeData[] => {
    const slides: AnimeData[] = [];
    const seenIds = new Set<number>();

    const addUnique = (pool: AnimeData[], count: number) => {
      let added = 0;
      for (const anime of pool) {
        if (added >= count) break;
        if (seenIds.has(anime.id)) continue;
        slides.push(anime);
        seenIds.add(anime.id);
        added++;
      }
    };

    // Mix trending, popular, and seasonal anime without triggering redundant queries
    addUnique(trendingAnime, 3);
    addUnique(popularAnime, 3);
    addUnique(seasonalAnime, 2);

    const fillRemaining = (pool: AnimeData[]) => {
      if (slides.length >= 8) return;
      addUnique(pool, 8 - slides.length);
    };

    fillRemaining(seasonalAnime);
    fillRemaining(popularAnime);
    fillRemaining(trendingAnime);

    if (slides.length === 0) {
      return [{
        id: 0, title: "Loading Anime...", image: "/placeholder.svg",
        category: "Loading...", rating: "N/A", year: "N/A",
        synopsis: "Loading content, please wait...",
      }];
    }
    return slides;
  };

  const slides = getFeatureSlides();

  const startSlideTimer = useCallback(() => {
    if (slideInterval.current) {
      clearInterval(slideInterval.current);
    }

    slideInterval.current = setInterval(() => {
      if (!isPaused) {
        setCurrentSlide((prev) => (prev + 1) % slides.length);
      }
    }, 6000);
  }, [isPaused, slides.length]);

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
    setIsPaused(!isPaused);
  };

  const handleWatchNow = (id: number) => {
    navigate(`/anime/${id}`);
  };

  const isLoading = trendingLoading && popularLoading && seasonalLoading;
  if (isLoading) {
    return (
      <section className="relative w-full h-[50vh] sm:h-[60vh] md:h-[70vh] lg:h-[80vh] bg-anime-darker flex items-center justify-center">
        <div className="animate-pulse text-white text-xl">Loading featured anime...</div>
      </section>
    );
  }

  return (
    <section className="relative w-full h-[50vh] sm:h-[60vh] md:h-[70vh] lg:h-[80vh] overflow-hidden">
      {isDesktop && showLiquid && (
        <div className="absolute inset-0 z-0 opacity-40 pointer-events-none">
          <Suspense fallback={null}>
            <Liquid className="w-full h-full" />
          </Suspense>
        </div>
      )}

      {/* Background Image Slider */}
      <div className="absolute inset-0 z-0">
        {slides.map((slide, index) => {
          const isCurrent = index === currentSlide;
          const isNext = index === (currentSlide + 1) % slides.length;
          if (!isCurrent && !isNext) return null;

          return (
            <div
              key={slide.id}
              className={`absolute inset-0 transition-opacity duration-700 ease-out transform-gpu ${
                isCurrent ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <img
                src={slide.image}
                alt={slide.title}
                fetchPriority={isCurrent ? 'high' : 'low'}
                loading={isCurrent ? 'eager' : 'lazy'}
                decoding="async"
                className="w-full h-full object-cover object-center"
              />
              <div
                className="absolute inset-0"
                style={{
                  background: 'linear-gradient(to bottom, rgba(13, 13, 21, 0.5), rgba(13, 13, 21, 0.9))',
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Content */}
      <div className="relative z-10 h-full flex flex-col justify-end">
        <div className="container mx-auto px-4 md:px-6 pb-10 sm:pb-14 md:pb-16 lg:pb-20">
          <div className="max-w-3xl">
            {slides.map((slide, index) => (
              <div
                key={slide.id}
                className={`p-6 rounded-2xl backdrop-blur-md bg-black/10 transition-all duration-700 ${
                  index === currentSlide 
                    ? 'opacity-100 transform translate-y-0' 
                    : 'opacity-0 transform translate-y-8 absolute'
                }`}
              >
                <div className="inline-flex items-center bg-anime-purple/20 backdrop-blur-sm px-3 py-1 rounded-full mb-4">
                  <div className="w-2 h-2 rounded-full bg-anime-purple mr-2 animate-pulse-soft"></div>
                  <span className="text-xs font-medium text-white">{slide.category}</span>
                  <div className="mx-2 h-3 w-px bg-white/20"></div>
                  <div className="flex items-center">
                    <svg className="w-3 h-3 text-yellow-400 mr-1" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"></path>
                    </svg>
                    <span className="text-xs font-medium text-white">{slide.rating}</span>
                  </div>
                </div>
                <h1 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold text-white mb-2 sm:mb-3 leading-tight">{slide.title}</h1>
                <p className="text-white/80 text-xs sm:text-sm md:text-base mb-4 sm:mb-6 max-w-2xl line-clamp-2 sm:line-clamp-3">
                  {slide.synopsis ? slide.synopsis.substring(0, 150) + '...' : 'No synopsis available.'}
                </p>
                <div className="flex flex-wrap gap-2 sm:gap-3">
                  <button 
                    className="inline-flex items-center px-4 sm:px-6 py-2 sm:py-3 bg-anime-purple text-white text-sm sm:text-base font-medium rounded-full hover:bg-anime-purple/90 transition-colors"
                    onClick={() => { handleWatchNow(slide.id); }}
                  >
                    <Play className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" /> Watch Now
                  </button>
                  <button 
                    className="inline-flex items-center px-4 sm:px-6 py-2 sm:py-3 bg-white/10 backdrop-blur-sm text-white text-sm sm:text-base font-medium rounded-full hover:bg-white/20 transition-colors"
                    onClick={() => { navigate(`/anime/${slide.id}`); }}
                  >
                    More Info <ChevronRight className="h-3 w-3 sm:h-4 sm:w-4 ml-1" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Slide Controls */}
      <div className="absolute bottom-6 left-1/2 transform -translate-x-1/2 z-20 flex items-center space-x-3">
        <button
          onClick={togglePause}
          className="p-3 md:p-2 rounded-full min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 flex items-center justify-center bg-black/30 backdrop-blur-sm hover:bg-black/50 transition-colors"
        >
          {isPaused ? <Play className="h-3 w-3 text-white" /> : <Pause className="h-3 w-3 text-white" />}
        </button>
        {slides.map((_, index) => (
          <button
            key={index}
            onClick={() => { handleSlideChange(index); }}
            className={`w-12 h-1 rounded-full transition-all ${
              index === currentSlide ? 'bg-anime-purple' : 'bg-white/30'
            }`}
          />
        ))}
      </div>
    </section>
  );
};

export default HeroSection;
