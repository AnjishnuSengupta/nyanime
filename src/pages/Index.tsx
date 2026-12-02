
import React, { useState } from 'react';
import Header from '../components/Header';
import HeroSection from '../components/HeroSection';
import CategoryRow from '../components/CategoryRow';
import AnimeCard from '../components/AnimeCard';
import ContinueWatching from '../components/ContinueWatching';
import { SEO, getOrganizationSchema } from '../lib/seo';
import { 
  useTrendingAnime, 
  usePopularAnime, 
  useSeasonalAnime 
} from '../hooks/useAnimeData';
import { CategorySkeleton, GridSkeleton, HeroSkeleton } from '../components/LoadingSkeletons';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ChevronRight, Star } from 'lucide-react';
import { toast } from '@/hooks/use-toast';

const GitHubIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

const Index = () => {
  const { data: trendingAnime = [], isLoading: trendingLoading } = useTrendingAnime();
  const { data: popularAnime = [], isLoading: popularLoading } = usePopularAnime();
  const { data: seasonalAnime = [], isLoading: seasonalLoading } = useSeasonalAnime();
  const [activeTab, setActiveTab] = useState('trending');

  // Helper function to deduplicate anime by ID
  const deduplicateAnime = (animeList: typeof popularAnime) => {
    const seen = new Set<number>();
    return animeList.filter(anime => {
      if (seen.has(anime.id)) return false;
      seen.add(anime.id);
      return true;
    });
  };

  // Create categories for highlights with deduplication
  const getNewAnime = () => {
    return deduplicateAnime(
      popularAnime.filter(anime => parseInt(anime.year) >= 2023)
    ).slice(0, 10);
  };
  
  const getActionAnime = () => {
    return deduplicateAnime(
      popularAnime.filter(anime => 
        anime.category.toLowerCase().includes('action')
      )
    ).slice(0, 10);
  };
  
  const getRomanceAnime = () => {
    return deduplicateAnime(
      popularAnime.filter(anime => 
        anime.category.toLowerCase().includes('romance')
      )
    ).slice(0, 10);
  };
  
  // Hot this week - deduplicate before rendering
  const getHotThisWeek = () => {
    return deduplicateAnime(
      [...popularAnime].sort(() => 0.5 - Math.random())
    ).slice(0, 10);
  };
  
  // Top rated - deduplicate and sort by rating
  const getTopRated = () => {
    return deduplicateAnime(
      [...popularAnime].sort((a, b) => {
        const ratingA = parseFloat(a.rating) || 0;
        const ratingB = parseFloat(b.rating) || 0;
        return ratingB - ratingA;
      })
    ).slice(0, 10);
  };

  if (trendingLoading && popularLoading && seasonalLoading) {
    return (
      <div className="min-h-screen bg-anime-darker animate-fade-in">
        <Header />
        <main>
          <HeroSkeleton />
          <CategorySkeleton />
          <GridSkeleton />
        </main>
      </div>
    );
  }

  const newAnime = getNewAnime();
  const actionAnime = getActionAnime();
  const romanceAnime = getRomanceAnime();
  const hotThisWeek = getHotThisWeek();
  const topRated = getTopRated();

  // Deduplicate main tab data
  const uniqueTrendingAnime = deduplicateAnime(trendingAnime);
  const uniquePopularAnime = deduplicateAnime(popularAnime);
  const uniqueSeasonalAnime = deduplicateAnime(seasonalAnime);

  return (
    <div className="min-h-screen bg-anime-darker animate-fade-in">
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
        
        {/* Continue Watching Section */}
        <ContinueWatching />
        
        {/* Featured Content Tabs */}
        <section className="py-4 sm:py-6 md:py-8">
          <div className="container mx-auto px-4 md:px-6">
            <Tabs 
              defaultValue="trending" 
              className="w-full"
              value={activeTab}
              onValueChange={setActiveTab}
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4 sm:mb-6">
                <div className="overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
                  <TabsList className="bg-anime-dark h-10 inline-flex w-auto min-w-full sm:min-w-0">
                    <TabsTrigger value="trending" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">Trending</TabsTrigger>
                    <TabsTrigger value="popular" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">Popular</TabsTrigger>
                    <TabsTrigger value="seasonal" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">Seasonal</TabsTrigger>
                    <TabsTrigger value="new" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">New</TabsTrigger>
                    <TabsTrigger value="hot" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">Hot</TabsTrigger>
                    <TabsTrigger value="top" className="text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 relative data-[state=active]:after:absolute data-[state=active]:after:-bottom-1 data-[state=active]:after:left-0 data-[state=active]:after:w-full data-[state=active]:after:h-0.5 data-[state=active]:after:bg-gradient-to-r data-[state=active]:after:from-anime-purple data-[state=active]:after:to-anime-pink data-[state=active]:after:animate-pulse">Top Rated</TabsTrigger>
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
                {popularLoading ? (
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
          {!popularLoading && hotThisWeek.length > 0 && (
            <CategoryRow 
              title="Hot This Week" 
              seeAllLink="/anime?category=hot"
              animeList={hotThisWeek}
            />
          )}
          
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
          
          {!popularLoading && romanceAnime.length > 0 && (
            <CategoryRow 
              title="Romance Anime" 
              seeAllLink="/anime?genre=romance"
              animeList={romanceAnime}
            />
          )}
        </>
        
        {/* Genres */}
        <section className="py-10 md:py-16 bg-anime-dark">
          <div className="container mx-auto px-4 md:px-6">
            <h2 className="text-2xl font-bold text-white mb-8 text-center">Explore by Genre</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 md:gap-4">
              {['Action', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Romance', 'Sci-Fi', 'Slice of Life', 'Adventure', 'Mystery', 'Supernatural', 'Sports'].map((genre) => (
                <a 
                  key={genre}
                  href={`/anime?genre=${genre.toLowerCase()}`} 
                  className="group glass-card p-8 flex flex-col items-center justify-center transition-transform hover:scale-105"
                >
                  <span className="text-lg font-semibold text-white group-hover:text-anime-purple transition-colors">{genre}</span>
                </a>
              ))}
            </div>
          </div>
        </section>
        
        {/* Newsletter */}
        <section className="py-16 md:py-24">
          <div className="container mx-auto px-4 md:px-6">
            <div className="max-w-3xl mx-auto text-center">
              <h2 className="text-3xl font-bold text-white mb-4">Stay Updated with New Releases</h2>
              <p className="text-white/70 mb-8">Get notified about new episodes, seasonal anime, and exclusive content.</p>
              <form className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto">
                <input 
                  type="email" 
                  placeholder="Enter your email" 
                  className="flex-1 px-4 py-3 rounded-lg bg-anime-gray border border-white/10 text-white focus:outline-none focus:ring-2 focus:ring-anime-purple"
                />
                <Button 
                  type="submit" 
                  className="px-6 py-3 bg-anime-purple text-white font-medium rounded-lg hover:bg-anime-purple/90 transition-colors"
                  onClick={(e) => {
                    e.preventDefault();
                    toast({
                      title: "Subscribed!",
                      description: "You've been added to our newsletter.",
                      duration: 3000,
                    });
                  }}
                >
                  Subscribe
                </Button>
              </form>
            </div>
          </div>
        </section>

        {/* Open Source / GitHub CTA */}
        <section className="pb-16 md:pb-20">
          <div className="container mx-auto px-4 md:px-6">
            <div className="max-w-4xl mx-auto glass-card rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 border border-white/10">
              <div className="text-center sm:text-left">
                <div className="inline-flex items-center gap-1.5 bg-anime-purple/20 px-3 py-1 rounded-full mb-3">
                  <Star className="h-3.5 w-3.5 text-yellow-400 fill-yellow-400" />
                  <span className="text-xs font-medium text-white">Open Source</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-white mb-1.5">Enjoying NyAnime? Star us on GitHub</h2>
                <p className="text-white/70 text-sm max-w-xl">
                  NyAnime is free and open source. Give our repository a star on GitHub to support ongoing updates and new features.
                </p>
              </div>
              <a
                href="https://github.com/AnjishnuSengupta/nyanime"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-6 py-3 bg-anime-purple text-white text-sm sm:text-base font-medium rounded-full hover:bg-anime-purple/90 transition-colors shrink-0"
              >
                <GitHubIcon className="h-4 w-4" />
                <span>Star us on GitHub</span>
                <Star className="h-4 w-4 text-yellow-400 fill-yellow-400" />
              </a>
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
