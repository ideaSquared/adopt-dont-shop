/**
 * Renders the real lib.components FileUpload (not the global test double) so a change to its
 * rejection wording breaks this test instead of silently bypassing the HEIC explanation.
 */

import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, renderWithProviders, screen } from '../../test-utils/render';
import PetFormModal from './PetFormModal';

vi.mock('@adopt-dont-shop/lib.components', async () =>
  vi.importActual<typeof import('@adopt-dont-shop/lib.components')>(
    '@adopt-dont-shop/lib.components'
  )
);

describe('PetFormModal — HEIC photos with the real FileUpload', () => {
  it('explains that iPhone HEIC photos are not supported, instead of the generic message', async () => {
    const uploadImage = vi.fn();
    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={() => Promise.resolve()}
        uploadImage={uploadImage}
      />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    const heicPhoto = new File(['heic'], 'IMG_0001.HEIC', { type: 'image/heic' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [heicPhoto] } });
    });

    expect(await screen.findByText(/iPhone HEIC photos are not supported yet/)).toBeInTheDocument();
    expect(screen.queryByText(/not an accepted file type/i)).not.toBeInTheDocument();
    expect(uploadImage).not.toHaveBeenCalled();
  });
});
