
import React, { useState, useEffect } from 'react';
import { Play, Star, Calendar, Clock, List, Heart } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from '@/hooks/use-toast';
import { updateFavorites, getUserData } from '@/services/firebaseAuthService';
import { handleImageLoadError } from '@/lib/mediaFallback';

interface AnimeCardProps {
  id: number | string;
  title: string;
  image: string;
  category: string;
  rating: string;
  year: string;
  episodes?: number;
  compact?: boolean;
  progress?: number;
}

const AnimeCard = ({ 
  id, 
  title, 
  image, 
  category, 
  rating, 
  year, 
  episodes, 
  compact = false,
  progress
}: AnimeCardProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const navigate = useNavigate();

  // Check if this anime is in favorites on mount
  useEffect(() => {
    const checkFavoriteStatus = async () => {
      const userId = localStorage.getItem('userId');
      if (!userId) return;
      
      try {
        const userData = await getUserData(userId);
        if (userData?.favorites) {
          const animeId = typeof id === 'string' ? parseInt(id) : id;
          const isFav = userData.favorites.some(fav => fav.animeId === animeId);
          setIsFavorite(isFav);
        }
      } catch (error) {
        console.error('Error checking favorite status:', error);
      }
    };
    
    checkFavoriteStatus();
  }, [id]);

  const handleClick = () => {
    navigate(`/anime/${id}`);
  };

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(`/anime/${id}/watch`);
  };

  const handleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation();
    
    const userId = localStorage.getItem('userId');
    if (!userId) {
      toast({
        title: "Login required",
        description: "Please sign in to add favorites",
        variant: "destructive",
        duration: 3000,
      });
      navigate('/signin');
      return;
    }

    if (isUpdating) return;
    setIsUpdating(true);

    try {
      const animeId = typeof id === 'string' ? parseInt(id) : id;
      const action = isFavorite ? 'remove' : 'add';
      
      await updateFavorites(userId, animeId, action);
      setIsFavorite(!isFavorite);
      
      toast({
        title: isFavorite ? "Removed from favorites" : "Added to favorites",
        description: `${title} has been ${isFavorite ? "removed from" : "added to"} your favorites`,
        duration: 3000,
      });
    } catch (error) {
      console.error('Error updating favorites:', error);
      toast({
        title: "Error",
        description: "Failed to update favorites. Please try again.",
        variant: "destructive",
        duration: 3000,
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCategoryClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    // Extract the first genre if multiple are present
    const firstGenre = category.split(',')[0].trim();
    navigate(`/anime?genre=${encodeURIComponent(firstGenre)}`);
  };

  return (
    <div 
      className={`group relative overflow-hidden ${compact ? 'rounded-lg' : 'rounded-xl md:rounded-2xl'} transition-transform duration-300 ease-out ${
        isHovered ? 'transform scale-105 shadow-lg' : ''
      } cursor-pointer`}
      onMouseEnter={() => { setIsHovered(true); }}
      onMouseLeave={() => { setIsHovered(false); }}
      onClick={handleClick}
      role="button"
      tabIndex={0}
      aria-label={`View details for ${title}`}
    >
      {/* Background Image */}
      <div
        className="w-full overflow-hidden bg-anime-gray/40"
        style={{ aspectRatio: compact ? '16/10' : '2/3' }}
      >
        <img
          src={image}
          alt={title}
          loading="lazy"
          decoding="async"
          onError={(e) => handleImageLoadError(e.currentTarget, image)}
          className="w-full h-full object-cover object-top"
        />
      </div>
      
      {/* Progress bar (if progress exists) */}
      {progress !== undefined && progress > 0 && (
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/30">
          <div 
            className="h-full bg-anime-purple" 
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
      
      {/* Overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent opacity-100" />
      
      {/* Content */}
      <div className="absolute inset-0 flex flex-col justify-end p-2 sm:p-3 md:p-4">
        {/* Title and Rating */}
        <h3 className="text-white font-semibold text-xs sm:text-sm md:text-base line-clamp-2 mb-1">{title}</h3>
        <div className="flex items-center justify-between text-[10px] sm:text-xs">
          <span 
            className="text-white/70 cursor-pointer hover:text-white"
            onClick={handleCategoryClick}
          >
            {category.split(',')[0].trim()}
          </span>
          <div className="flex items-center">
            <Star className="h-3 w-3 text-yellow-400 mr-1" fill="currentColor" />
            <span className="text-white">{rating}</span>
          </div>
        </div>
      </div>
      
      {/* Hover Effect */}
      <div 
        className={`absolute inset-0 bg-black/70 backdrop-blur-sm flex flex-col justify-center items-center p-4 transition-opacity duration-300 ${
          isHovered ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button 
          aria-label={`Play ${title}`}
          className="w-12 h-12 rounded-full bg-anime-purple flex items-center justify-center mb-3 animate-scale-up"
          onClick={handlePlay}
        >
          <Play className="h-5 w-5 text-white" fill="currentColor" />
        </button>
        <h3 className="text-white font-semibold text-center mb-1">{title}</h3>
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs mb-2">
          <div className="flex items-center text-white/70">
            <Calendar className="h-3 w-3 mr-1" />
            <span>{year}</span>
          </div>
          {episodes && (
            <div className="flex items-center text-white/70">
              <List className="h-3 w-3 mr-1" />
              <span>{episodes} Episodes</span>
            </div>
          )}
          <div className="flex items-center text-white/70">
            <Clock className="h-3 w-3 mr-1" />
            <span>24 min/ep</span>
          </div>
        </div>
        <div 
          className="inline-flex items-center bg-white/10 px-3 py-1 rounded-full cursor-pointer hover:bg-anime-purple/20 transition-colors"
          onClick={handleCategoryClick}
        >
          <span className="text-xs font-medium text-white">{category.split(',')[0].trim()}</span>
        </div>
        
        {/* Favorite button */}
        <button 
          aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
          onClick={handleFavorite}
          className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/50 flex items-center justify-center transition-colors hover:bg-black/70"
        >
          <Heart 
            className={`h-4 w-4 ${isFavorite ? 'text-red-500' : 'text-white'}`} 
            fill={isFavorite ? "currentColor" : "none"}
          />
        </button>
      </div>
    </div>
  );
};

export default AnimeCard;
