/**
 * Behavioural tests for the rescue PetFormModal.
 *
 * Documents:
 *   - ADS-578: the adoption fee field accepts only non-negative numeric
 *     values (up to 2 decimal places) and rejects free-text values such as
 *     "free", "£150", or "tbd".
 *   - ADS-574: the image upload field — multi-file picker, per-file states
 *     (pending/uploading/uploaded/error), drag-to-reorder, inline mime/size
 *     validation, and the `images` URL array in the submit payload.
 */

import type { ImageUploadResponse } from '@adopt-dont-shop/lib.api';
import type { Pet, PetCreateData, PetUpdateData } from '@adopt-dont-shop/lib.pets';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  waitFor,
  within,
} from '../../test-utils/render';
import PetFormModal from './PetFormModal';

type SubmitArg = PetCreateData | PetUpdateData;

// Pre-ADS-646 the form gated submission on name + breed + colour + short
// description. After ADS-646 only the name is required, but we still type
// into the same fields here so existing assertions about the submission
// payload keep working. (Breed is a picker now: PetFormModal.breeds.test.tsx.)
const fillRequiredFields = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/pet name/i), 'Rex');
  await user.type(screen.getByLabelText(/^colour/i), 'Brown');
  await user.type(screen.getByLabelText(/short description/i), 'A friendly dog.');
};

describe('PetFormModal — minimum required fields (ADS-646)', () => {
  it('publishes a pet with only the name filled in (other fields default)', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    // No breed / colour / description / age — just submit.
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.name).toBe('Rex');
    // Backend requires type / gender / size / ageGroup — the form supplies
    // safe defaults so staff don't have to choose to publish.
    expect(submitted.type).toBe('dog');
    expect(submitted.gender).toBe('male');
    expect(submitted.size).toBe('medium');
    expect(submitted.ageGroup).toBe('adult');
  });

  it('shows a hint banner explaining that only the name is required', () => {
    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} />
    );

    expect(screen.getByText(/only the pet's name is required to publish/i)).toBeInTheDocument();
  });

  it('does not block submission when breed, colour or short description are empty', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/breed is required/i)).toBeNull();
    expect(screen.queryByText(/color is required/i)).toBeNull();
    expect(screen.queryByText(/short description is required/i)).toBeNull();
  });
});

describe('PetFormModal — adoption fee field (ADS-578)', () => {
  it('renders the adoption fee as a numeric input with a £ currency adornment', () => {
    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} />
    );

    const feeInput = screen.getByLabelText(/adoption fee/i);
    expect(feeInput).toHaveAttribute('type', 'number');
    expect(feeInput).toHaveAttribute('min', '0');
    expect(feeInput).toHaveAttribute('step', '0.01');
    expect(screen.getByText('£')).toBeInTheDocument();
  });

  it('drops non-numeric characters typed into the field (browser-enforced numeric input)', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} />
    );

    const feeInput = screen.getByLabelText(/adoption fee/i);
    await user.type(feeInput, 'free');
    // The browser's number input filters letters; the visible value stays empty.
    expect((feeInput as HTMLInputElement).value).toBe('');
  });

  it('rejects values with more than 2 decimal places and blocks submission', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const { container } = renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />
    );

    await fillRequiredFields(user);
    // step="0.01" doesn't actually block typed values in jsdom — exercise
    // the form-level guard that rejects sub-pence precision.
    fireEvent.change(screen.getByLabelText(/adoption fee/i), { target: { value: '150.123' } });

    const form = container.querySelector('form');
    if (!form) {
      throw new Error('form not found');
    }
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByText(/adoption fee must be a non-negative number/i)).toBeInTheDocument();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('accepts a valid two-decimal amount and submits', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);

    await fillRequiredFields(user);
    await user.type(screen.getByLabelText(/adoption fee/i), '150.5');
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.adoptionFee).toBe('150.5');
  });

  it('accepts an empty fee (optional field)', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);

    await fillRequiredFields(user);
    // Leave the adoption fee blank.
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });
});

describe('PetFormModal — image upload field (ADS-574)', () => {
  const makeImageFile = (name = 'photo.png', size = 1024, mime = 'image/png'): File => {
    const blob = new Blob([new Uint8Array(size)], { type: mime });
    return new File([blob], name, { type: mime });
  };

  const makeUploadResponse = (suffix: string): ImageUploadResponse => ({
    url: `/uploads/pets/pets_${suffix}.png`,
    thumbnail_url: `/uploads/pets/pets_${suffix}.thumb.png`,
    original_filename: `photo-${suffix}.png`,
    size_bytes: 1024,
    content_type: 'image/png',
  });

  it('renders a multi-file image picker', () => {
    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    expect(fileInput).toHaveAttribute('type', 'file');
    expect(fileInput).toHaveAttribute('multiple');
    expect(fileInput).toHaveAttribute('accept', expect.stringContaining('image/'));
  });

  it('rejects non-image files with an inline error and never calls the upload service', async () => {
    const uploadImage = vi.fn(() => Promise.resolve(makeUploadResponse('x')));
    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={() => Promise.resolve()}
        uploadImage={uploadImage}
      />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [badFile] } });
    });

    expect(await screen.findByText(/not an accepted file type/i)).toBeInTheDocument();
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('explains that iPhone HEIC photos are not supported, instead of the generic message', async () => {
    const uploadImage = vi.fn(() => Promise.resolve(makeUploadResponse('x')));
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

    expect(
      await screen.findByText(
        'iPhone HEIC photos are not supported yet. Choose the photo from your photo library or save it as a JPG first.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/not an accepted file type/i)).not.toBeInTheDocument();
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('keeps the rejection message when a selection mixes an image and a non-image', async () => {
    const uploadImage = vi.fn(() => Promise.resolve(makeUploadResponse('x')));
    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={() => Promise.resolve()}
        uploadImage={uploadImage}
      />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    const goodFile = makeImageFile('dog.png', 1024);
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [goodFile, badFile] } });
    });

    expect(await screen.findByText(/notes.txt is not an accepted file type/i)).toBeInTheDocument();
    expect(uploadImage).toHaveBeenCalledTimes(1);

    // A later selection of only valid images clears the old message.
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [makeImageFile('cat.png', 1024)] } });
    });
    await waitFor(() =>
      expect(screen.queryByText(/not an accepted file type/i)).not.toBeInTheDocument()
    );
  });

  it('rejects files above the size limit with an inline error', async () => {
    const uploadImage = vi.fn(() => Promise.resolve(makeUploadResponse('x')));
    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={() => Promise.resolve()}
        uploadImage={uploadImage}
      />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    const oversize = makeImageFile('huge.png', 11 * 1024 * 1024);
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [oversize] } });
    });

    expect(await screen.findByText(/too large/i)).toBeInTheDocument();
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('progresses an image through uploading -> uploaded and stores its url in the create payload', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());

    // Hold the upload promise so the test can observe the uploading state.
    let resolveUpload: (response: ImageUploadResponse) => void = () => {};
    const uploadImage = vi.fn(
      () =>
        new Promise<ImageUploadResponse>(resolve => {
          resolveUpload = resolve;
        })
    );

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [makeImageFile('rex.png')] } });
    });

    expect(await screen.findByText(/uploading/i)).toBeInTheDocument();
    expect(uploadImage).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpload(makeUploadResponse('rex'));
    });

    await waitFor(() => {
      expect(screen.queryByText(/uploading/i)).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.images).toEqual(['/uploads/pets/pets_rex.png']);
  });

  it('surfaces an inline upload error and blocks submission until errored images are resolved (UX P0/P1 #10)', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());

    const uploadImage = vi.fn(() => Promise.reject(new Error('Server is down')));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [makeImageFile('rex.png')] } });
    });

    expect(await screen.findByText(/this photo didn't upload/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    // The form refuses to submit and surfaces a remove-or-retry message
    // instead of silently dropping the failed image.
    expect(await screen.findByText(/some photos did not upload/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('offers Try again on a failed photo and uploads it again from the same file', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockRejectedValueOnce(new Error('Server is down'))
      .mockResolvedValueOnce(makeUploadResponse('rex'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/add pet photos/i), {
        target: { files: [makeImageFile('rex.png')] },
      });
    });

    await user.click(await screen.findByRole('button', { name: /try again: rex\.png/i }));

    await waitFor(() => expect(uploadImage).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    );
    await user.click(screen.getByRole('button', { name: /add pet/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].images).toEqual(['/uploads/pets/pets_rex.png']);
  });

  it('does not save while a photo is still uploading', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi.fn(() => new Promise<ImageUploadResponse>(() => {}));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/add pet photos/i), {
        target: { files: [makeImageFile('rex.png')] },
      });
    });
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    expect(await screen.findByText(/still uploading/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('lets the user remove an uploaded image before submission', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockResolvedValueOnce(makeUploadResponse('a'))
      .mockResolvedValueOnce(makeUploadResponse('b'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, {
        target: { files: [makeImageFile('a.png'), makeImageFile('b.png')] },
      });
    });

    await waitFor(() => {
      expect(uploadImage).toHaveBeenCalledTimes(2);
    });

    const removeButtons = await screen.findAllByRole('button', { name: /remove image/i });
    await user.click(removeButtons[0]);

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.images).toEqual(['/uploads/pets/pets_b.png']);
  });

  it('moves an image to the primary slot when the "make first" control is clicked', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockResolvedValueOnce(makeUploadResponse('a'))
      .mockResolvedValueOnce(makeUploadResponse('b'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, {
        target: { files: [makeImageFile('a.png'), makeImageFile('b.png')] },
      });
    });

    await waitFor(() => {
      expect(uploadImage).toHaveBeenCalledTimes(2);
    });

    const makePrimaryButtons = await screen.findAllByRole('button', { name: /make first/i });
    // The first image is already primary so its button is disabled; click the
    // second one to promote it.
    await user.click(makePrimaryButtons[1]);

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.images).toEqual(['/uploads/pets/pets_b.png', '/uploads/pets/pets_a.png']);
  });

  it('moves the cover image via drag-and-drop reordering (ADS-646)', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockResolvedValueOnce(makeUploadResponse('a'))
      .mockResolvedValueOnce(makeUploadResponse('b'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, {
        target: { files: [makeImageFile('a.png'), makeImageFile('b.png')] },
      });
    });

    await waitFor(() => {
      expect(uploadImage).toHaveBeenCalledTimes(2);
    });

    // Wait for both uploads to resolve and the rows to enter the
    // "uploaded" state (draggable=true).
    await waitFor(() => {
      const items = screen
        .getAllByRole('listitem')
        .filter(li => li.getAttribute('draggable') === 'true');
      expect(items).toHaveLength(2);
    });

    const items = screen
      .getAllByRole('listitem')
      .filter(li => li.getAttribute('draggable') === 'true');

    // Drag the second photo onto the first slot — the dropped item should
    // become the new cover. Each event is wrapped in its own act() so the
    // React state update for `dragIndex` is committed before the next
    // event reads it.
    await act(async () => {
      fireEvent.dragStart(items[1]);
    });
    await act(async () => {
      fireEvent.dragOver(items[0]);
    });
    await act(async () => {
      fireEvent.drop(items[0]);
    });
    await act(async () => {
      fireEvent.dragEnd(items[1]);
    });

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    // After the drop, image "b" is at index 0 (the cover slot) and "a"
    // follows. The submit payload preserves the order.
    expect(submitted.images).toEqual(['/uploads/pets/pets_b.png', '/uploads/pets/pets_a.png']);
  });

  it('exposes keyboard-accessible Move up / Move down controls that reorder images', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockResolvedValueOnce(makeUploadResponse('a'))
      .mockResolvedValueOnce(makeUploadResponse('b'))
      .mockResolvedValueOnce(makeUploadResponse('c'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    await fillRequiredFields(user);

    const fileInput = screen.getByLabelText(/add pet photos/i);
    await act(async () => {
      fireEvent.change(fileInput, {
        target: {
          files: [makeImageFile('a.png'), makeImageFile('b.png'), makeImageFile('c.png')],
        },
      });
    });

    await waitFor(() => {
      expect(uploadImage).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /move down: a\.png/i })).toBeEnabled();
    });

    // Click "Move down" on the first photo — a.png moves to index 1, b.png
    // moves to index 0 (becoming the cover).
    await user.click(screen.getByRole('button', { name: /move down: a\.png/i }));

    // After the move the aria-labels reflect the new positions: the first
    // row can no longer move up; the last row can no longer move down.
    expect(screen.getByRole('button', { name: /move up: b\.png/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move down: c\.png/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.images).toEqual([
      '/uploads/pets/pets_b.png',
      '/uploads/pets/pets_a.png',
      '/uploads/pets/pets_c.png',
    ]);
  });

  it('refuses to add more files once the max count is reached', async () => {
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const uploadImage = vi
      .fn<(file: File) => Promise<ImageUploadResponse>>()
      .mockResolvedValue(makeUploadResponse('x'));

    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={() => {}}
        onSubmit={onSubmit}
        uploadImage={uploadImage}
      />
    );

    const fileInput = screen.getByLabelText(/add pet photos/i);
    // 11 files in a single drop — only the first 10 should be accepted.
    const files = Array.from({ length: 11 }, (_, i) => makeImageFile(`p${i}.png`));
    await act(async () => {
      fireEvent.change(fileInput, { target: { files } });
    });

    expect(await screen.findByText(/maximum of 10 images/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(uploadImage).toHaveBeenCalledTimes(10);
    });
  });

  it('does not render a seeded existing-photo thumbnail whose stored URL is unsafe (ADS-1343)', () => {
    const pet = {
      pet_id: 'pet-1',
      name: 'Rex',
      images: [
        // Seeded from the pet record, not this session's upload — the
        // stored URL is untrusted until it clears resolveFileUrl.
        { url: 'javascript:alert(1)', is_primary: true, order_index: 0 },
      ],
    } as unknown as Pet;

    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} pet={pet} />
    );

    expect(screen.queryByAltText('javascript:alert(1)')).toBeNull();
  });

  it('renders a seeded existing-photo thumbnail when the stored URL is a safe https URL (ADS-1343)', () => {
    const pet = {
      pet_id: 'pet-1',
      name: 'Rex',
      images: [{ url: 'https://cdn.example.com/rex.jpg', is_primary: true, order_index: 0 }],
    } as unknown as Pet;

    renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={() => Promise.resolve()} pet={pet} />
    );

    expect(screen.getByAltText('rex.jpg')).toHaveAttribute(
      'src',
      'https://cdn.example.com/rex.jpg'
    );
  });
});

// Focus trapping, Escape, overlay click and focus return are provided by the shared Modal and
// covered in lib.components; here we only check the form is presented through it.
describe('PetFormModal as a dialog', () => {
  it('is presented as a dialog titled after its purpose', () => {
    renderWithProviders(<PetFormModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Add New Pet' })).toBeInTheDocument();
  });

  it('renders nothing while closed', () => {
    renderWithProviders(<PetFormModal isOpen={false} onClose={vi.fn()} onSubmit={vi.fn()} />);

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('PetFormModal — behaviour fields', () => {
  it('shows compatibility answers as Unknown until chosen, and submits the ticked flags', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);

    expect(screen.getByLabelText('Good with Dogs')).toHaveTextContent('Unknown');
    expect(screen.getByLabelText('Energy Level')).toHaveTextContent('Medium');

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.click(screen.getByLabelText('House Trained'));
    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0][0].houseTrained).toBe(true);
    expect(onSubmit.mock.calls[0][0].goodWithDogs).toBeUndefined();
  });
});

describe('PetFormModal discard guard', () => {
  const renderOpen = (onClose: () => void) =>
    renderWithProviders(
      <PetFormModal
        isOpen={true}
        onClose={onClose}
        onSubmit={() => Promise.resolve()}
        uploadImage={() => Promise.resolve(makeUploadResponse('x'))}
      />
    );

  it('closes straight away when nothing has been typed', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderOpen(onClose);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks before throwing away typed changes, and keeps them if the user goes back', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderOpen(onClose);

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Discard changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/pet name/i)).toHaveValue('Rex');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('PetFormModal — collapsible sections on phones', () => {
  const toggleFor = (name: string) => screen.getByRole('button', { name });

  it('starts with only the Basics section open', () => {
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={vi.fn()} />);

    expect(toggleFor('Basics')).toHaveAttribute('aria-expanded', 'true');
    for (const name of ['Adoption', 'Descriptions', 'Photos', 'Behaviour and health']) {
      expect(toggleFor(name)).toHaveAttribute('aria-expanded', 'false');
    }
  });

  it('opens and closes a section when its heading is tapped', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={vi.fn()} />);

    await user.click(toggleFor('Photos'));
    expect(toggleFor('Photos')).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggleFor('Photos'));
    expect(toggleFor('Photos')).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the section that holds a field with an error when saving fails', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    const { container } = renderWithProviders(
      <PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />
    );
    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    // The number input drops letters, so set a sub-pence value directly.
    fireEvent.change(screen.getByLabelText(/adoption fee/i), { target: { value: '150.123' } });
    expect(toggleFor('Adoption')).toHaveAttribute('aria-expanded', 'false');

    const form = container.querySelector('form');
    if (!form) {
      throw new Error('form not found');
    }
    fireEvent.submit(form);

    expect(await screen.findByText(/non-negative number/i)).toBeInTheDocument();
    expect(toggleFor('Adoption')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleFor('Photos')).toHaveAttribute('aria-expanded', 'false');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('still submits values typed into a collapsed section', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderWithProviders(<PetFormModal isOpen={true} onClose={() => {}} onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.type(screen.getByLabelText(/short description/i), 'A friendly dog.');

    await user.click(screen.getByRole('button', { name: /add pet/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].shortDescription).toBe('A friendly dog.');
  });
});

describe('PetFormModal — full screen on phones', () => {
  const originalMatchMedia = window.matchMedia;

  const pretendToBeAPhone = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as typeof window.matchMedia;
  };

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const renderForm = (
    onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve()),
    onClose = vi.fn()
  ) => renderWithProviders(<PetFormModal isOpen={true} onClose={onClose} onSubmit={onSubmit} />);

  it('opens full screen on a phone', () => {
    pretendToBeAPhone();
    renderForm();

    expect(screen.getByRole('dialog')).toHaveAttribute('data-full-screen-on-phones', 'true');
  });

  it('pins Cancel and Add Pet in the footer on a phone, outside the scrolling form', () => {
    pretendToBeAPhone();
    const { container } = renderForm();

    const footer = screen.getByTestId('modal-footer');
    expect(within(footer).getByRole('button', { name: 'Add Pet' })).toBeInTheDocument();
    expect(within(footer).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(container.querySelector('form')?.contains(footer)).toBe(false);
    expect(screen.getAllByRole('button', { name: 'Add Pet' })).toHaveLength(1);
  });

  it('saves the pet from the pinned button', async () => {
    pretendToBeAPhone();
    const user = userEvent.setup();
    const onSubmit = vi.fn((_data: SubmitArg) => Promise.resolve());
    renderForm(onSubmit);

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.click(
      within(screen.getByTestId('modal-footer')).getByRole('button', { name: 'Add Pet' })
    );

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].name).toBe('Rex');
  });

  it('asks "Discard changes?" when the pinned Cancel is used after typing, and not when nothing changed', async () => {
    pretendToBeAPhone();
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderForm(undefined, onClose);

    await user.click(
      within(screen.getByTestId('modal-footer')).getByRole('button', { name: 'Cancel' })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    await user.type(screen.getByLabelText(/pet name/i), 'Rex');
    await user.click(
      within(screen.getByTestId('modal-footer')).getByRole('button', { name: 'Cancel' })
    );

    expect(await screen.findByText('Discard changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps Cancel and Add Pet at the end of the form on a wide screen', () => {
    const { container } = renderForm();

    expect(screen.queryByTestId('modal-footer')).not.toBeInTheDocument();
    const form = container.querySelector('form');
    expect(
      within(form as HTMLElement).getByRole('button', { name: 'Add Pet' })
    ).toBeInTheDocument();
    expect(within(form as HTMLElement).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});
