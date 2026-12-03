import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Header from '../components/Header';
import AnimeCard from '../components/AnimeCard';
import AvatarSelector from '../components/AvatarSelector';
import { UserIcon, Settings, LogOut, Edit2, PlayCircle, History, Heart, X } from 'lucide-react';
import { getUserData, updateUserProfile, removeFromHistory, logoutUser } from '@/services/firebaseAuthService';
import { fetchMultipleAnimeInfo, getAnimeInfoWithFallback } from '@/services/animeDataService';
import { SEO } from '@/lib/seo';

type ProfileTab = 'watchlist' | 'history' | 'favorites';

interface ProfileProps {
  defaultTab?: ProfileTab;
}

interface UserProfile {
  id: string;
  username: string;
  email: string;
  avatar?: string;
  watchlist: Array<{animeId: number, addedAt: Date}>;
  history: Array<{animeId: number, episodeId: number, progress: number, timestamp: number, lastWatched: Date, animeTitle?: string}>;
  favorites: Array<{animeId: number, addedAt: Date}>;
}

interface AnimeCardProps {
  id: number;
  title: string;
  image: string;
  category: string;
  rating: string;
  year: string;
  episodes: number;
  progress?: number;
}

const VALID_TABS: readonly ProfileTab[] = ['watchlist', 'history', 'favorites'];

const resolveProfileTab = (tabParam: string | null, fallback: ProfileTab = 'watchlist'): ProfileTab => {
  if (tabParam && VALID_TABS.includes(tabParam as ProfileTab)) {
    return tabParam as ProfileTab;
  }
  return fallback;
};

const Profile = ({ defaultTab = 'watchlist' }: ProfileProps) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<ProfileTab>(() =>
    resolveProfileTab(searchParams.get('tab'), defaultTab)
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editedUsername, setEditedUsername] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [watchlist, setWatchlist] = useState<AnimeCardProps[]>([]);
  const [history, setHistory] = useState<AnimeCardProps[]>([]);
  const [favorites, setFavorites] = useState<AnimeCardProps[]>([]);
  const [isAvatarSelectorOpen, setIsAvatarSelectorOpen] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    setActiveTab(resolveProfileTab(searchParams.get('tab'), defaultTab));
  }, [searchParams, defaultTab]);

  const handleTabChange = (value: string) => {
    const nextTab = resolveProfileTab(value, defaultTab);
    setActiveTab(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  const loadUserProfile = async (userId: string) => {
    try {
      const userData = await getUserData(userId);
      
      const profile: UserProfile = {
        id: userData.id,
        username: userData.username,
        email: userData.email,
        avatar: userData.avatar,
        watchlist: userData.watchlist,
        history: userData.history,
        favorites: userData.favorites
      };
      
      setUser(profile);
      setEditedUsername(userData.username);
      
      // Collect all unique positive anime IDs to fetch in parallel
      const allAnimeIds = new Set<number>();
      userData.watchlist.forEach(item => {
        if (Number(item.animeId) > 0) allAnimeIds.add(Number(item.animeId));
      });
      userData.history.forEach(item => {
        if (Number(item.animeId) > 0) allAnimeIds.add(Number(item.animeId));
      });
      userData.favorites.forEach(item => {
        if (Number(item.animeId) > 0) allAnimeIds.add(Number(item.animeId));
      });
      
      // Fetch all anime info in one batch
      const uniqueIds = Array.from(allAnimeIds);
      const allAnimeInfo = uniqueIds.length > 0 ? await fetchMultipleAnimeInfo(uniqueIds) : [];
      
      // Create a map for quick lookup
      const animeMap = new Map<number, NonNullable<typeof allAnimeInfo[0]>>();
      allAnimeInfo.forEach(info => {
        if (info) {
          animeMap.set(info.malId, info);
        }
      });
      
      // Build watchlist cards from map
      if (userData.watchlist.length > 0) {
        const watchlistCards = userData.watchlist
          .map(item => animeMap.get(Number(item.animeId)))
          .filter((info): info is NonNullable<typeof info> => info !== undefined)
          .map(info => ({
            id: info.malId,
            title: info.title,
            image: info.image,
            category: info.genres?.join(', ') || 'Unknown',
            rating: 'N/A',
            year: info.releaseYear || 'Unknown',
            episodes: info.totalEpisodes || 0
          }));
        setWatchlist(watchlistCards);
      } else {
        setWatchlist([]);
      }
      
      // Build history cards sorted by most recently watched
      if (userData.history.length > 0) {
        const sortedHistory = [...userData.history].sort((a, b) => {
          const timeA = a.lastWatched instanceof Date ? a.lastWatched.getTime() : new Date(a.lastWatched).getTime();
          const timeB = b.lastWatched instanceof Date ? b.lastWatched.getTime() : new Date(b.lastWatched).getTime();
          return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
        });

        const historyCards = await Promise.all(
          sortedHistory.map(async (historyItem) => {
            const numericId = Number(historyItem.animeId);
            if (!Number.isFinite(numericId) || numericId <= 0) return null;
            const info =
              animeMap.get(numericId) ||
              (historyItem.animeTitle
                ? await getAnimeInfoWithFallback(numericId, historyItem.animeTitle)
                : null);
            if (!info) return null;
            return {
              id: info.malId,
              title: info.title,
              image: info.image,
              category: info.genres?.join(', ') || 'Unknown',
              rating: 'N/A',
              year: info.releaseYear || 'Unknown',
              episodes: info.totalEpisodes || 0,
              progress: historyItem.progress || 0
            };
          })
        );
        setHistory(historyCards.filter((card): card is NonNullable<typeof card> => card !== null));
      } else {
        setHistory([]);
      }
      
      // Build favorites cards from map
      if (userData.favorites.length > 0) {
        const favoritesCards = userData.favorites
          .map(item => animeMap.get(Number(item.animeId)))
          .filter((info): info is NonNullable<typeof info> => info !== undefined)
          .map(info => ({
            id: info.malId,
            title: info.title,
            image: info.image,
            category: info.genres?.join(', ') || 'Unknown',
            rating: 'N/A',
            year: info.releaseYear || 'Unknown',
            episodes: info.totalEpisodes || 0
          }));
        setFavorites(favoritesCards);
      } else {
        setFavorites([]);
      }
      
      setIsLoading(false);
    } catch (error) {
      console.error("Failed to fetch user data:", error);
      toast({
        title: "Error loading profile",
        description: "Please try again later",
        variant: "destructive",
      });
      navigate('/signin');
    }
  };

  useEffect(() => {
    const userId = localStorage.getItem('userId');
    if (!userId) {
      navigate('/signin');
      return;
    }

    loadUserProfile(userId);

    const handleHistorySync = () => {
      loadUserProfile(userId);
    };
    window.addEventListener('watchHistoryUpdated', handleHistorySync);
    return () => {
      window.removeEventListener('watchHistoryUpdated', handleHistorySync);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, toast]);

  const handleRemoveHistoryItem = async (animeId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!user) return;

    setHistory(prev => prev.filter(item => Number(item.id) !== Number(animeId)));
    try {
      await removeFromHistory(user.id, animeId);
      toast({
        title: "Removed from history",
        description: "Removed anime from your watch history.",
      });
    } catch (error) {
      console.error('Error removing history item:', error);
      await loadUserProfile(user.id);
      toast({
        title: "Error",
        description: "Failed to remove item from history. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch {
      localStorage.removeItem('userId');
      localStorage.removeItem('user');
      localStorage.removeItem('continueWatching');
    }
    toast({
      title: "Logged out",
      description: "You have been successfully logged out",
    });
    navigate('/');
  };

  const handleSaveProfile = () => {
    if (!user) return;
    
    setIsLoading(true);
    
    updateUserProfile(user.id, {
      username: editedUsername,
      avatar: user.avatar
    })
      .then(() => {
        const updatedUser = {
          ...user,
          username: editedUsername,
        };
        setUser(updatedUser);
        setIsEditing(false);
        
        toast({
          title: "Profile updated",
          description: "Your profile has been successfully updated",
        });
      })
      .catch((error) => {
        console.error('Error updating profile:', error);
        toast({
          title: "Update failed",
          description: "Failed to update profile. Please try again.",
          variant: "destructive",
        });
      })
      .finally(() => {
        setIsLoading(false);
      });
  };

  const handleAvatarSelect = (avatarUrl: string) => {
    if (!user) return;
    
    updateUserProfile(user.id, {
      avatar: avatarUrl
    })
      .then(() => {
        const updatedUser = {
          ...user,
          avatar: avatarUrl,
        };
        setUser(updatedUser);
        
        toast({
          title: "Avatar updated",
          description: "Your profile avatar has been updated",
        });
      })
      .catch((error) => {
        console.error('Error updating avatar:', error);
        toast({
          title: "Update failed",
          description: "Failed to update avatar. Please try again.",
          variant: "destructive",
        });
      });
  };

  const handleSettingsClick = () => {
    navigate('/settings');
  };

  if (isLoading) {
    return <div className="min-h-screen bg-anime-darker flex items-center justify-center">Loading...</div>;
  }

  if (!user) {
    return <div className="min-h-screen bg-anime-darker flex items-center justify-center">User not found</div>;
  }

  return (
    <>
      <SEO
        title="Profile | NyAnime"
        description="Manage your NyAnime profile, watchlist, and viewing history."
        robots={{ noindex: true, follow: true }}
      />
      <div className="min-h-screen bg-anime-darker">
      <Header />
      
      <main className="container mx-auto px-4 py-6 sm:py-8 md:py-16 mt-16">
        <div className="glass-card p-4 sm:p-6 md:p-8 rounded-xl mb-6 sm:mb-8 md:mb-10">
          <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
            <div className="relative">
              <div className="w-24 h-24 md:w-32 md:h-32 bg-anime-gray/50 rounded-full flex items-center justify-center text-white text-5xl overflow-hidden">
                {user.avatar ? (
                  <img src={user.avatar} alt={user.username} className="w-full h-full object-cover" />
                ) : (
                  <UserIcon className="w-12 h-12" />
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="absolute bottom-0 right-0 rounded-full w-8 h-8 p-0 bg-anime-purple hover:bg-anime-purple/90 border-0"
                onClick={() => { setIsAvatarSelectorOpen(true); }}
              >
                <Edit2 className="w-4 h-4 text-white" />
              </Button>
            </div>
            
            <div className="flex-1 text-center md:text-left">
              {isEditing ? (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="username" className="text-sm text-white/70 block mb-1">Username</label>
                    <Input
                      id="username"
                      value={editedUsername}
                      onChange={(e) => { setEditedUsername(e.target.value); }}
                      className="bg-anime-gray/50 border-white/10 text-white max-w-xs"
                    />
                  </div>
                  
                  <div className="flex gap-3">
                    <Button
                      onClick={handleSaveProfile}
                      className="bg-anime-purple hover:bg-anime-purple/90"
                      disabled={isLoading}
                    >
                      {isLoading ? 'Saving...' : 'Save Changes'}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setIsEditing(false);
                        setEditedUsername(user.username);
                      }}
                      className="border-white/10 text-white hover:bg-white/10"
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                    <h1 className="text-2xl md:text-3xl font-bold text-white">{user.username}</h1>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => { setIsEditing(true); }}
                      className="border-white/10 text-white hover:bg-white/10 self-center md:self-start"
                    >
                      <Edit2 className="w-4 h-4 mr-2" /> Edit Profile
                    </Button>
                  </div>
                  <p className="text-white/60 mt-1">{user.email}</p>
                </>
              )}
              
              <div className="mt-6 flex flex-wrap gap-3">
                <Button
                  variant="outline"
                  className="border-white/10 text-white hover:bg-white/10"
                  onClick={handleSettingsClick}
                >
                  <Settings className="w-4 h-4 mr-2" /> Settings
                </Button>
                <Button
                  variant="outline"
                  className="border-white/10 text-red-400 hover:bg-red-400/10"
                  onClick={handleLogout}
                >
                  <LogOut className="w-4 h-4 mr-2" /> Log Out
                </Button>
              </div>
            </div>
          </div>
        </div>
        
        <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
          <TabsList className="inline-flex w-full sm:w-auto backdrop-blur-md bg-white/5 border border-white/10 p-1 rounded-xl mb-8 h-auto flex-wrap sm:flex-nowrap justify-center gap-1">
            <TabsTrigger 
              value="watchlist" 
              className="inline-flex items-center justify-center whitespace-nowrap data-[state=active]:bg-anime-purple data-[state=active]:text-white rounded-lg px-4 py-2 text-white/70 hover:text-white transition-all duration-300 text-sm font-medium min-w-[120px]"
            >
              <PlayCircle className="w-4 h-4 mr-2" /> Watchlist
            </TabsTrigger>
            <TabsTrigger 
              value="history" 
              className="inline-flex items-center justify-center whitespace-nowrap data-[state=active]:bg-anime-purple data-[state=active]:text-white rounded-lg px-4 py-2 text-white/70 hover:text-white transition-all duration-300 text-sm font-medium min-w-[120px]"
            >
              <History className="w-4 h-4 mr-2" /> History
            </TabsTrigger>
            <TabsTrigger 
              value="favorites" 
              className="inline-flex items-center justify-center whitespace-nowrap data-[state=active]:bg-anime-purple data-[state=active]:text-white rounded-lg px-4 py-2 text-white/70 hover:text-white transition-all duration-300 text-sm font-medium min-w-[120px]"
            >
              <Heart className="w-4 h-4 mr-2" /> Favorites
            </TabsTrigger>
          </TabsList>
          
          <TabsContent value="watchlist" className="mt-0 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {watchlist.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-6">
                {watchlist.map((anime) => (
                  <AnimeCard 
                    key={anime.id}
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
            ) : (
              <div className="glass-card rounded-2xl p-12 flex flex-col items-center justify-center text-center min-h-[300px]">
                <div className="w-20 h-20 bg-anime-purple/10 rounded-full flex items-center justify-center mb-6">
                  <PlayCircle className="w-10 h-10 text-anime-purple/50" />
                </div>
                <h3 className="text-xl font-bold text-white mb-2">Your Watchlist is Empty</h3>
                <p className="text-white/50 max-w-md mx-auto mb-6">
                  Keep track of anime you want to watch by adding them to your watchlist.
                </p>
                <Button onClick={() => navigate('/anime')} className="bg-anime-purple hover:bg-anime-purple/90 rounded-xl">
                  Explore Anime
                </Button>
              </div>
            )}
          </TabsContent>
          
          <TabsContent value="history" className="mt-0 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {history.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-6">
                {history.map((anime) => (
                  <div key={anime.id} className="relative group">
                    <AnimeCard 
                      id={anime.id}
                      title={anime.title}
                      image={anime.image}
                      category={anime.category}
                      rating={anime.rating}
                      year={anime.year}
                      episodes={anime.episodes}
                      progress={anime.progress}
                    />
                    <Button
                      type="button"
                      size="sm"
                      aria-label={`Remove ${anime.title} from history`}
                      onClick={(e) => handleRemoveHistoryItem(anime.id, e)}
                      className="absolute top-2 right-2 z-20 h-7 w-7 p-0 rounded-full bg-red-500/85 hover:bg-red-500 text-white backdrop-blur-md shadow-md opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity duration-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="glass-card rounded-2xl p-12 flex flex-col items-center justify-center text-center min-h-[300px]">
                <div className="w-20 h-20 bg-anime-purple/10 rounded-full flex items-center justify-center mb-6">
                  <History className="w-10 h-10 text-anime-purple/50" />
                </div>
                <h3 className="text-xl font-bold text-white mb-2">No Watch History</h3>
                <p className="text-white/50 max-w-md mx-auto mb-6">
                  Anime you watch will automatically appear here so you can easily pick up where you left off.
                </p>
                <Button onClick={() => navigate('/anime')} className="bg-anime-purple hover:bg-anime-purple/90 rounded-xl">
                  Start Watching
                </Button>
              </div>
            )}
          </TabsContent>
          
          <TabsContent value="favorites" className="mt-0 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {favorites.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-6">
                {favorites.map((anime) => (
                  <AnimeCard 
                    key={anime.id}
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
            ) : (
              <div className="glass-card rounded-2xl p-12 flex flex-col items-center justify-center text-center min-h-[300px]">
                <div className="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center mb-6">
                  <Heart className="w-10 h-10 text-red-500/50" />
                </div>
                <h3 className="text-xl font-bold text-white mb-2">No Favorites Yet</h3>
                <p className="text-white/50 max-w-md mx-auto mb-6">
                  Show some love! Add your absolute favorite anime here to easily access them anytime.
                </p>
                <Button onClick={() => navigate('/anime')} className="bg-anime-purple hover:bg-anime-purple/90 rounded-xl">
                  Find Favorites
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </main>
      
      {/* Avatar Selector Modal */}
      <AvatarSelector
        isOpen={isAvatarSelectorOpen}
        onClose={() => { setIsAvatarSelectorOpen(false); }}
        onSelect={handleAvatarSelect}
        currentAvatar={user?.avatar}
      />
      </div>
    </>
  );
};

export default Profile;
