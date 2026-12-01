import { petService } from '@/services';
import { resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import { useQuery } from '@tanstack/react-query';
import React from 'react';
import { Link } from 'react-router';
import * as styles from './PetsYouMightLike.css';

const MAX_SUGGESTIONS = 6;

type PetsYouMightLikeProps = {
  petId: string;
};

/**
 * Suggestions shown after a rejection. The server already leaves out adopted,
 * held and capped pets; this only caps the list. Renders nothing while loading,
 * on failure, or when there is nothing to suggest.
 */
export const PetsYouMightLike: React.FC<PetsYouMightLikeProps> = ({ petId }) => {
  const similarQuery = useQuery({
    queryKey: ['pets', petId, 'similar', MAX_SUGGESTIONS],
    queryFn: () => petService.getSimilarPets(petId, MAX_SUGGESTIONS),
  });
  const pets = (similarQuery.data ?? []).slice(0, MAX_SUGGESTIONS);

  if (pets.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby={`pets-you-might-like-${petId}`}>
      <h2 className={styles.title} id={`pets-you-might-like-${petId}`}>
        Pets you might like
      </h2>
      <ul className={styles.list}>
        {pets.map(pet => {
          const photo = pet.images?.find(image => image.is_primary) ?? pet.images?.[0];
          const photoUrl = resolveFileUrl(photo?.thumbnail_url ?? photo?.url);
          return (
            <li key={pet.pet_id}>
              <Link className={styles.petLink} to={`/pets/${pet.pet_id}`}>
                {photoUrl && <img className={styles.petImage} src={photoUrl} alt='' />}
                <span className={styles.petName}>{pet.name}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
