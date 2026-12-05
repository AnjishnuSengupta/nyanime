
import React, { useMemo, useState, useEffect } from 'react';
import Header from '../components/Header';
import HeroSection from '../components/HeroSection';
import CategoryRow from '../components/CategoryRow';
import AnimeCard from '../components/AnimeCard';
import ContinueWatching from '../components/ContinueWatching';
import NotificationPermissionBanner from '../components/NotificationPermissionBanner';
import { SEO, getOrganizationSchema } from '../lib/seo';
import { 
  useTrendingAnime, 
  usePopularAnime, 
  useSeasonalAnime 
} from '../hooks/useAnimeData';
import { CategorySkeleton, GridSkeleton, HeroSkeleton } from '../components/LoadingSkeletons';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BellRing, ChevronRight } from 'lucide-react';
import { reportContentBlocked } from '@/lib/mediaFallback';
import { toast } from '@/hooks/use-toast';
import {
  getNotificationPermission,
  isEpisodeAlertsEnabled,
  requestEpisodeNotifications,
} from '@/services/episodeNotificationService';

const GitHubIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

const deduplicateAnime = <T extends { id: number }>(animeList: T[]): T[] => {
  const seen = new Set<number>();
  return animeList.filter((anime) => {
    if (seen.has(anime.id)) return false;
    seen.add(anime.id);
    return true;
  });
};

const Index = () => {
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
  const [activeTab, setActiveTab] = useState('trending');
  const [notifPermission, setNotifPermission] = useState(getNotificationPermission);
  const [alertsActive, setAlertsActive] = useState(isEpisodeAlertsEnabled);

  useEffect(() => {
    const syncAlerts = () => {
      setNotifPermission(getNotificationPermission());
      setAlertsActive(isEpisodeAlertsEnabled());
    };
    window.addEventListener('episodeAlertsChanged', syncAlerts);
    return () => window.removeEventListener('episodeAlertsChanged', syncAlerts);
  }, []);

  const uniqueTrendingAnime = useMemo(() => deduplicateAnime(trendingAnime), [trendingAnime]);
  const uniquePopularAnime = useMemo(() => deduplicateAnime(popularAnime), [popularAnime]);
  const uniqueSeasonalAnime = useMemo(() => deduplicateAnime(seasonalAnime), [seasonalAnime]);

  const newAnime = useMemo(
    () => uniquePopularAnime.filter((anime) => parseInt(anime.year, 10) >= 2023).slice(0, 10),
    [uniquePopularAnime]
  );

  const actionAnime = useMemo(
    () => uniquePopularAnime.filter((anime) => anime.category.toLowerCase().includes('action')).slice(0, 10),
    [uniquePopularAnime]
  );

  const hotThisWeek = useMemo(
    () => uniqueTrendingAnime.slice(0, 10),
    [uniqueTrendingAnime]
  );

  const topRated = useMemo(
    () =>
      [...uniquePopularAnime]
        .sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0))
        .slice(0, 10),
    [uniquePopularAnime]
  );

  const allEmptyAfterLoad =
    !trendingLoading &&
    !popularLoading &&
    !seasonalLoading &&
    uniqueTrendingAnime.length === 0 &&
    uniquePopularAnime.length === 0 &&
    uniqueSeasonalAnime.length === 0;

  const handleRetryCatalog = () => {
    refetchTrending();
    refetchPopular();
    refetchSeasonal();
  };

  useEffect(() => {
    if (allEmptyAfterLoad) {
      reportContentBlocked('catalog');
    }
  }, [allEmptyAfterLoad]);

  useEffect(() => {
    const onRetry = () => {
      refetchTrending();
      refetchPopular();
      refetchSeasonal();
    };
    window.addEventListener('nyanime:retry-catalog', onRetry);
    return () => window.removeEventListener('nyanime:retry-catalog', onRetry);
  }, [refetchTrending, refetchPopular, refetchSeasonal]);

  if (trendingLoading && popularLoading && seasonalLoading) {
    return (
      <div className="min-h-screen bg-anime-darker">
        <Header />
        <main>
          <HeroSkeleton />
          <CategorySkeleton />
          <GridSkeleton />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-anime-darker">
      <SEO
        title="Watch Anime Online Free - Top Trending & Popular Series"
        description="Watch thousands of anime series and movies in high quality for free. Nyanime features trending anime, popular series, seasonal releases, and top-rated shows with clean streaming."
        keywords={['nyanime', 'watch anime', 'anime online', 'free anime', 'trending anime', 'popular anime', 'anime streaming', 'best anime site', 'seasonal anime', 'anime series', 'anime movies']}
        canonicalUrl="https://www.nyanime.qd.je/"
        ogType="website"
        jsonLd={getOrganizationSchema()}
      />
      <Header />
      
      <main>
        <HeroSection />

        {/* Notification Permission Banner */}
        <NotificationPermissionBanner />

        {/* Continue Watching Section */}
        <ContinueWatching />
        
        {/* Featured Content Tabs */}
        <section className="py-5 sm:py-7 md:py-9">
          <div className="container mx-auto px-4 md:px-6">
            <Tabs 
              defaultValue="trending" 
              className="w-full"
              value={activeTab}
              onValueChange={setActiveTab}
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5 sm:mb-6">
                <div className="overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
                  <TabsList className="bg-white/[0.04] border border-white/10 p-1 rounded-full h-auto inline-flex w-auto gap-1">
                    <TabsTrigger value="trending" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">Trending</TabsTrigger>
                    <TabsTrigger value="popular" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">Popular</TabsTrigger>
                    <TabsTrigger value="seasonal" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">Seasonal</TabsTrigger>
                    <TabsTrigger value="new" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">New</TabsTrigger>
                    <TabsTrigger value="hot" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">Hot</TabsTrigger>
                    <TabsTrigger value="top" className="text-xs sm:text-sm whitespace-nowrap rounded-full px-3.5 py-1.5 text-white/70 data-[state=active]:bg-anime-purple data-[state=active]:text-white data-[state=active]:shadow-sm transition-colors">Top Rated</TabsTrigger>
                  </TabsList>
                </div>
                <a href="/anime" className="text-xs sm:text-sm text-anime-purple flex items-center hover:underline whitespace-nowrap ml-4 sm:ml-0">
                  Explore All <ChevronRight className="h-4 w-4" />
                </a>
              </div>
              
              <TabsContent value="trending" className="mt-0">
                {trendingLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {uniqueTrendingAnime.slice(0, 10).map((anime, index) => (
                      <AnimeCard 
                        key={`trending-${anime.id}-${index}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                        progress={anime.id % 2 === 0 ? (anime.id * 17) % 100 : undefined}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
              
              <TabsContent value="popular" className="mt-0">
                {popularLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {uniquePopularAnime.slice(0, 10).map((anime) => (
                      <AnimeCard 
                        key={`popular-${anime.id}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
              
              <TabsContent value="seasonal" className="mt-0">
                {seasonalLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {uniqueSeasonalAnime.slice(0, 10).map((anime) => (
                      <AnimeCard 
                        key={`seasonal-${anime.id}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
              
              <TabsContent value="new" className="mt-0">
                {popularLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {newAnime.map((anime) => (
                      <AnimeCard 
                        key={`new-${anime.id}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
              
              <TabsContent value="hot" className="mt-0">
                {trendingLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {hotThisWeek.map((anime) => (
                      <AnimeCard 
                        key={`hot-${anime.id}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
              
              <TabsContent value="top" className="mt-0">
                {popularLoading ? (
                  <GridSkeleton />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {topRated.map((anime) => (
                      <AnimeCard 
                        key={`top-${anime.id}`}
                        id={anime.id}
                        title={anime.title}
                        image={anime.image}
                        category={anime.category}
                        rating={anime.rating}
                        year={anime.year}
                        episodes={anime.episodes}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            {allEmptyAfterLoad && (
              <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
                <p className="text-sm text-white/75 mb-3">
                  Could not reach the anime catalog right now. Please try again.
                </p>
                <Button
                  type="button"
                  onClick={handleRetryCatalog}
                  className="rounded-full bg-anime-purple hover:bg-anime-purple/90"
                >
                  Retry Loading Anime
                </Button>
              </div>
            )}
          </div>
        </section>
        
        {/* Category Rows */}
        <>
          {seasonalLoading ? (
            <CategorySkeleton />
          ) : (
            <CategoryRow 
              title="This Season's Anime" 
              seeAllLink="/anime?category=seasonal"
              animeList={uniqueSeasonalAnime}
            />
          )}
          
          {popularLoading ? (
            <CategorySkeleton />
          ) : (
            <CategoryRow 
              title="Most Popular" 
              seeAllLink="/anime?category=popular"
              animeList={uniquePopularAnime}
            />
          )}
          
          {/* Additional highlight sections */}
          {!popularLoading && topRated.length > 0 && (
            <CategoryRow 
              title="Top Rated Anime" 
              seeAllLink="/anime?category=top"
              animeList={topRated}
            />
          )}
          
          {!popularLoading && actionAnime.length > 0 && (
            <CategoryRow 
              title="Action Anime" 
              seeAllLink="/anime?genre=action"
              animeList={actionAnime}
            />
          )}
        </>
        
        {/* Genres */}
        <section
          className="py-10 md:py-14 bg-anime-dark/60 border-t border-white/5"
          style={{ contentVisibility: 'auto', containIntrinsicSize: '0 280px' }}
        >
          <div className="container mx-auto px-4 md:px-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl sm:text-2xl font-bold text-white">Explore by Genre</h2>
              <a href="/anime" className="text-xs sm:text-sm text-anime-purple hover:underline flex items-center">
                All Genres <ChevronRight className="h-4 w-4 ml-0.5" />
              </a>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 md:gap-3.5">
              {['Action', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Romance', 'Sci-Fi', 'Slice of Life', 'Adventure', 'Mystery', 'Supernatural', 'Sports'].map((genre) => (
                <a 
                  key={genre}
                  href={`/anime?genre=${genre.toLowerCase()}`} 
                  className="group glass-card rounded-xl px-4 py-3.5 border border-white/10 hover:border-anime-purple/40 hover:bg-anime-purple/10 flex items-center justify-between transition-[border-color,background-color] duration-200"
                >
                  <span className="text-sm sm:text-base font-medium text-white group-hover:text-anime-purple transition-colors">{genre}</span>
                  <ChevronRight className="h-4 w-4 text-white/40 group-hover:text-anime-purple transition-colors" />
                </a>
              ))}
            </div>
          </div>
        </section>
        
        {/* Episode Release Alerts */}
        <section className="py-12 md:py-16">
          <div className="container mx-auto px-4 md:px-6">
            <div className="max-w-3xl mx-auto glass-card rounded-2xl border border-white/10 p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
              <div className="text-center sm:text-left">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-anime-purple/15 border border-anime-purple/25 px-3 py-1 text-xs font-medium text-anime-purple mb-3">
                  <BellRing className="h-3.5 w-3.5" />
                  <span>Episode Alerts</span>
                </div>
                <h2 className="text-2xl font-bold text-white mb-1.5">Never miss a new episode</h2>
                <p className="text-white/65 text-sm max-w-md">
                  Enable browser notifications to get an instant alert when an anime you&apos;re watching releases a new episode.
                </p>
              </div>
              {notifPermission !== 'unsupported' && (
                <Button
                  type="button"
                  disabled={notifPermission === 'denied' || alertsActive}
                  className="px-6 py-3 bg-anime-purple text-white font-semibold rounded-full hover:bg-anime-purple/90 active:scale-[0.97] transition-[transform,background-color] duration-150 shrink-0 disabled:opacity-70"
                  onClick={async () => {
                    const result = await requestEpisodeNotifications();
                    setNotifPermission(result);
                    setAlertsActive(isEpisodeAlertsEnabled());
                    if (result === 'granted') {
                      toast({
                        title: 'Episode alerts enabled',
                        description: "We'll alert you as soon as new episodes drop.",
                      });
                    } else if (result === 'denied') {
                      toast({
                        title: 'Notifications blocked',
                        description: 'Please allow notifications in your browser settings to enable alerts.',
                        variant: 'destructive',
                      });
                    }
                  }}
                >
                  {alertsActive
                    ? 'Notifications Active'
                    : notifPermission === 'denied'
                    ? 'Blocked in Browser'
                    : 'Enable Notifications'}
                </Button>
              )}
            </div>
          </div>
        </section>
      </main>
      
      {/* Footer */}
      <footer className="bg-anime-dark border-t border-white/10 py-10">
        <div className="container mx-auto px-4 md:px-6">
          <div className="flex flex-col md:flex-row justify-between items-center">
            <div className="mb-6 md:mb-0">
              <div className="text-white font-bold text-2xl tracking-tighter">
                <span className="text-anime-purple">Ny</span>Anime
              </div>
              <p className="text-white/60 mt-2 text-sm">The ultimate anime streaming platform</p>
            </div>
            <div className="flex flex-wrap gap-8 justify-center">
              <div>
                <h3 className="text-white font-medium mb-3">Navigation</h3>
                <ul className="space-y-2">
                  <li><a href="/" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Home</a></li>
                  <li><a href="/anime" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Genres</a></li>
                  <li><a href="/anime?category=seasonal" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Seasonal</a></li>
                  <li><a href="/anime?category=popular" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Popular</a></li>
                </ul>
              </div>
              <div>
                <h3 className="text-white font-medium mb-3">Legal</h3>
                <ul className="space-y-2">
                  <li><a href="/terms" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Terms of Service</a></li>
                  <li><a href="/privacy" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Privacy Policy</a></li>
                  <li><a href="/copyright" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Copyright</a></li>
                </ul>
              </div>
              <div>
                <h3 className="text-white font-medium mb-3">Connect</h3>
                <ul className="space-y-2">
                  <li><a href="/contact" className="text-white/60 text-sm hover:text-anime-purple transition-colors">Contact Us</a></li>
                  <li><a href="/about" className="text-white/60 text-sm hover:text-anime-purple transition-colors">About</a></li>
                  <li><a href="/faq" className="text-white/60 text-sm hover:text-anime-purple transition-colors">FAQ</a></li>
                  <li>
                    <a
                      href="https://github.com/AnjishnuSengupta/nyanime"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-white/60 text-sm hover:text-anime-purple transition-colors"
                    >
                      <GitHubIcon className="h-3.5 w-3.5" />
                      <span>GitHub</span>
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-10 border-t border-white/10 pt-6 text-center">
            <p className="text-white/60 text-sm">© 2026 NyAnime. All rights reserved.</p>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Index;
