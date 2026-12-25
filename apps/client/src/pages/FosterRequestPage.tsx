import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { ApiError, AuthenticationError } from '@adopt-dont-shop/lib.api';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import {
  Alert,
  Button,
  Container,
  ErrorState,
  FormField,
  PageHeader,
  PetImage,
  Spinner,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { formatDisplayDate, resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import { loginPathFor } from '@/components/rescue/recruitment';
import { useFosterRequest, useRespondToFosterRequest } from '@/hooks/useFosterRequest';
import type { Pet } from '@/services';
import type {
  FosterRequest,
  FosterRequestAnswer,
  FosterRequestReply,
} from '@/services/fosterRequestService';
import { usePetDetails } from './usePetDetails';
import { useRescue } from './useRescueDetails';
import * as shared from './RecruitmentApplicationPage.css';
import * as styles from './FosterRequestPage.css';

// Mirrors the rescue service's limit in RespondToFosterRequest.
const NOTE_MAX = 500;

// "Medium dog", from the pet's size and species tokens ('extra_small', 'small_mammal').
const describeAnimal = ({ size, species }: FosterRequest): string => {
  const words = `${size} ${species === 'other' ? 'animal' : species}`.replace(/_/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

type FocusableHeadingProps = { id: string; focused: boolean; children: React.ReactNode };

// Takes focus when it replaces the control the foster just used, so keyboard and
// screen reader users land on what changed.
const FocusableHeading: React.FC<FocusableHeadingProps> = ({ id, focused, children }) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focused) {
      headingRef.current?.focus();
    }
  }, [focused]);
  return (
    <h2 id={id} ref={headingRef} tabIndex={-1} className={shared.sectionTitle}>
      {children}
    </h2>
  );
};

const PetSummary: React.FC<{ request: FosterRequest; pet: Pet | undefined }> = ({
  request,
  pet,
}) => {
  const animal = describeAnimal(request);
  const photo = pet?.images?.find(image => image.is_primary) ?? pet?.images?.[0];
  return (
    <section className={styles.pet} aria-labelledby='foster-request-pet'>
      {pet && (
        <div className={styles.petPhoto}>
          <PetImage
            src={resolveFileUrl(photo?.thumbnail_url ?? photo?.url)}
            alt={pet.name}
            className={styles.petPhotoImage}
            eager
          />
        </div>
      )}
      <div className={styles.petDetails}>
        <h2 id='foster-request-pet' className={shared.sectionTitle}>
          {pet?.name ?? animal}
        </h2>
        {pet && <p className={shared.bodyText}>{pet.breed ? `${animal}, ${pet.breed}` : animal}</p>}
        <p className={shared.bodyText}>Foster needed from {formatDisplayDate(request.neededBy)}</p>
      </div>
    </section>
  );
};

const NoLongerNeeded: React.FC<{
  request: FosterRequest;
  reply: FosterRequestReply | undefined;
  rescueName: string;
}> = ({ request, reply, rescueName }) => (
  <section className={styles.section} aria-labelledby='foster-request-closed'>
    <h2 id='foster-request-closed' className={shared.sectionTitle}>
      This request is no longer needed
    </h2>
    <p className={shared.bodyText}>
      {request.status === 'filled'
        ? `${rescueName} has found a foster.`
        : `${rescueName} is no longer looking for a foster for this animal.`}
      {request.status === 'filled' &&
        reply?.answer === 'can_take' &&
        ' Thank you for offering. If they chose you, they will be in touch.'}
    </p>
  </section>
);

type ReplySentProps = {
  reply: FosterRequestReply;
  petName: string;
  rescueName: string;
  focused: boolean;
  onChange: () => void;
};

const ReplySent: React.FC<ReplySentProps> = ({ reply, petName, rescueName, focused, onChange }) => (
  <section className={styles.section} aria-labelledby='foster-request-replied'>
    <FocusableHeading id='foster-request-replied' focused={focused}>
      {reply.answer === 'can_take'
        ? `You said you can take ${petName}`
        : `You said you can’t take ${petName}`}
    </FocusableHeading>
    <p className={shared.bodyText}>
      {reply.answer === 'can_take'
        ? `${rescueName} has your reply and will be in touch if they choose you.`
        : `Thank you for letting ${rescueName} know.`}
    </p>
    {reply.note && <p className={styles.freeText}>Your note: {reply.note}</p>}
    <Button variant='outline' size='lg' onClick={onChange}>
      Change my reply
    </Button>
  </section>
);

type ReplyFailure = { message: string; signIn?: boolean };

const replyFailureFor = (err: unknown): ReplyFailure => {
  if (err instanceof ApiError && err.status === 429) {
    return { message: 'You have replied too many times for now. Please wait a minute.' };
  }
  if (err instanceof AuthenticationError) {
    return { message: 'You have been signed out. Sign in again to reply.', signIn: true };
  }
  return { message: 'Something went wrong. Please try again.' };
};

type ReplyFormProps = {
  petName: string;
  initialNote: string;
  focused: boolean;
  sending: FosterRequestAnswer | null;
  error: unknown;
  onReply: (answer: FosterRequestAnswer, note: string) => void;
};

const ReplyForm: React.FC<ReplyFormProps> = ({
  petName,
  initialNote,
  focused,
  sending,
  error,
  onReply,
}) => {
  const location = useLocation();
  const [note, setNote] = useState(initialNote);
  const failure = error ? replyFailureFor(error) : null;

  return (
    <section className={styles.replyForm} aria-labelledby='foster-request-question'>
      <FocusableHeading id='foster-request-question' focused={focused}>
        Can you take {petName}?
      </FocusableHeading>
      <FormField
        label='Add a note, such as when you could start (optional)'
        htmlFor='foster-request-note'
      >
        <TextArea
          id='foster-request-note'
          value={note}
          onChange={event => setNote(event.target.value)}
          maxLength={NOTE_MAX}
          showCharacterCount
          rows={2}
          fullWidth
        />
      </FormField>

      {failure && (
        <Alert variant='error' title='Your reply was not sent'>
          {failure.message}
          {failure.signIn && (
            <>
              {' '}
              <Link to={loginPathFor(location.pathname)}>Sign in</Link>
            </>
          )}
        </Alert>
      )}

      <div className={styles.answers}>
        <Button
          size='lg'
          isLoading={sending === 'can_take'}
          disabled={sending !== null}
          onClick={() => onReply('can_take', note)}
        >
          I can take this animal
        </Button>
        <Button
          variant='outline'
          size='lg'
          isLoading={sending === 'cannot'}
          disabled={sending !== null}
          onClick={() => onReply('cannot', note)}
        >
          I can’t
        </Button>
      </div>
      <p className={shared.bodyText}>
        Your reply is sent straight away. You can change it while the request is open.
      </p>
    </section>
  );
};

const FosterRequestContent: React.FC<{ requestId: string }> = ({ requestId }) => {
  const { user } = useAuth();
  const requestQuery = useFosterRequest(requestId);
  const request = requestQuery.data;
  // Both only add detail: a pet that is not publicly listed cannot be read here, and the request
  // already says what kind of animal it is.
  const petQuery = usePetDetails(request?.petId, {});
  const rescueQuery = useRescue(request?.rescueId);
  const respond = useRespondToFosterRequest(requestId);
  const [step, setStep] = useState<'opened' | 'replied' | 'changing'>('opened');

  if (requestQuery.isLoading || petQuery.isLoading || rescueQuery.isLoading) {
    return (
      <div className={shared.spinnerWrapper}>
        <Spinner size='lg' label='Loading the request' />
      </div>
    );
  }
  if (request === undefined) {
    return (
      <ErrorState
        message='We couldn’t load this request. Please try again.'
        onRetry={() => void requestQuery.refetch()}
      />
    );
  }
  if (request === null) {
    return (
      <section className={styles.section} aria-labelledby='foster-request-none'>
        <h2 id='foster-request-none' className={shared.sectionTitle}>
          This request was not sent to you
        </h2>
        <p className={shared.bodyText}>
          Only the fosters a rescue asked can see a request and reply. Check that you are signed in
          with the account the rescue contacted.
        </p>
      </section>
    );
  }

  const rescueName = rescueQuery.data?.name ?? 'The rescue';
  const petName = petQuery.data?.name ?? 'this animal';
  // Rescue staff get every foster's reply from this endpoint, so pick out this person's own.
  const ownReply = request.responses.find(reply => reply.userId === user?.userId);

  const handleReply = (answer: FosterRequestAnswer, note: string) => {
    respond.mutate({ answer, note }, { onSuccess: () => setStep('replied') });
  };
  const handleChange = () => {
    respond.reset();
    setStep('changing');
  };

  const renderReply = () => {
    if (request.status !== 'open') {
      return <NoLongerNeeded request={request} reply={ownReply} rescueName={rescueName} />;
    }
    if (ownReply && step !== 'changing') {
      return (
        <ReplySent
          reply={ownReply}
          petName={petName}
          rescueName={rescueName}
          focused={step === 'replied'}
          onChange={handleChange}
        />
      );
    }
    return (
      <ReplyForm
        petName={petName}
        initialNote={ownReply?.note ?? ''}
        focused={step === 'changing'}
        sending={respond.isPending ? respond.variables.answer : null}
        error={respond.error}
        onReply={handleReply}
      />
    );
  };

  return (
    <div className={styles.sections}>
      <PetSummary request={request} pet={petQuery.data} />
      <section className={styles.section} aria-labelledby='foster-request-message'>
        <h2 id='foster-request-message' className={shared.sectionTitle}>
          Message from {rescueQuery.data?.name ?? 'the rescue'}
        </h2>
        <p className={styles.freeText}>{request.message}</p>
      </section>
      {renderReply()}
    </div>
  );
};

/**
 * A foster's reply to a placement request (#1927), at /foster/requests/:requestId,
 * the link services/notifications puts in the notification and its email. The
 * rescue service only lets the fosters it asked read and answer a request.
 * Signed-out visitors sign in and come back.
 */
export const FosterRequestPage: React.FC = () => {
  const { requestId = '' } = useParams<{ requestId: string }>();
  const location = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();

  if (authLoading) {
    return (
      <div className={shared.spinnerWrapper}>
        <Spinner size='lg' label='Loading' />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to={loginPathFor(location.pathname)} replace />;
  }

  return (
    <Container size='sm' className={shared.pageContainer}>
      <PageHeader className={shared.header} title='Foster request' />
      <FosterRequestContent key={requestId} requestId={requestId} />
    </Container>
  );
};
