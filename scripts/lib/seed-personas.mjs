/**
 * The fixed dev/e2e persona dataset, generated through the gateway by
 * scripts/seed.mjs.
 *
 * Nothing here carries an id: the API assigns them, and everything that needs
 * one (e2e, the dev login panel) looks rows up by email or name. The emails and
 * the shared password are a contract with e2e/fixtures/roles.ts and
 * packages/lib.dev-tools/src/data/seededUsers.ts.
 *
 * The super_admin is not listed: it is the one account written with SQL
 * (services/auth/src/db/seed.ts), because creating any admin through the API
 * needs an admin to already exist.
 */

export const SUPER_ADMIN_EMAIL = 'superadmin@adoptdontshop.dev';

// Created by the super_admin through POST /api/v1/admin/users, then activated
// by redeeming the invitation.
export const ADMINS = [
  {
    email: 'admin@adoptdontshop.dev',
    firstName: 'System',
    lastName: 'Administrator',
    role: 'admin',
  },
  {
    email: 'moderator@adoptdontshop.dev',
    firstName: 'Content',
    lastName: 'Moderator',
    role: 'moderator',
  },
];

// Created and verified by the super_admin. `key` is only a local handle the
// staff and pets below use to point at their rescue. Postcodes are real, active
// UK postcodes (checked against api.postcodes.io): the rescue service geocodes
// them on create/update, and a made-up or terminated one leaves the rescue
// without coordinates, so no distance on the swipe cards.
// `plan` is set by the super_admin after the rescue exists. Neither rescue is on
// `free`: the E2E suite adds more pets and staff to them than that plan allows.
export const RESCUES = [
  {
    key: 'paws',
    plan: 'professional',
    name: 'Paws Rescue',
    email: 'hello@pawsrescue.dev',
    phone: '+441612345678',
    address: '1 Piccadilly Gardens',
    city: 'Manchester',
    postcode: 'M1 2WD',
    country: 'GB',
    contactPerson: 'Rescue Manager',
    description: 'A community rescue rehoming dogs and cats across the North West.',
  },
  {
    key: 'happyTails',
    plan: 'growth',
    name: 'Happy Tails Rescue',
    email: 'hello@happytailsrescue.dev',
    phone: '+441171234567',
    address: '10 Broad Quay',
    city: 'Bristol',
    postcode: 'BS1 4DJ',
    country: 'GB',
    contactPerson: 'Maria Garcia',
    description: 'Specialists in senior-dog adoption and long-term foster care.',
  },
];

// Invited to their rescue by the super_admin, then accepted through
// POST /api/v1/invitations/accept (which provisions the account).
// `admin: true` makes the persona a rescue admin: only an admin can invite and manage staff or edit
// the rescue's settings, so the E2E journeys that do that sign in as one of these. The seed sets the
// flag explicitly, not by relying on who happens to join first.
export const STAFF = [
  {
    email: 'rescue.manager@pawsrescue.dev',
    firstName: 'Rescue',
    lastName: 'Manager',
    rescue: 'paws',
    title: 'Rescue Manager',
    admin: true,
  },
  {
    email: 'sarah.johnson@pawsrescue.dev',
    firstName: 'Sarah',
    lastName: 'Johnson',
    rescue: 'paws',
    title: 'Veterinary Technician',
  },
  {
    email: 'maria@happytailsrescue.dev',
    firstName: 'Maria',
    lastName: 'Garcia',
    rescue: 'happyTails',
    title: 'Director',
    admin: true,
  },
];

// Self-registered through POST /api/v1/auth/register, then email-verified.
export const ADOPTERS = [
  {
    email: 'john.smith@gmail.com',
    firstName: 'John',
    lastName: 'Smith',
    phoneNumber: '+447700900001',
  },
  {
    email: 'emily.davis@yahoo.com',
    firstName: 'Emily',
    lastName: 'Davis',
    phoneNumber: '+447700900002',
  },
  {
    email: 'michael.brown@outlook.com',
    firstName: 'Michael',
    lastName: 'Brown',
    phoneNumber: '+447700900003',
  },
];

// Created by a staff member of `rescue` (`createdBy`), then moved to `status`
// through the pet status machine. Pets always start 'available'. `breed` is a
// breed NAME from the pets service's catalogue for the pet's `type`; the
// service resolves it to a breed id. `featured` pets fill the client home
// page's Featured Pets section (how pets get featured for real, e.g. paid
// slots, is not decided yet).
export const PETS = [
  {
    name: 'Buddy',
    rescue: 'paws',
    createdBy: 'rescue.manager@pawsrescue.dev',
    type: 'dog',
    breed: 'Labrador Retriever',
    gender: 'male',
    size: 'large',
    ageGroup: 'adult',
    status: 'available',
    featured: true,
    shortDescription: 'A friendly Labrador looking for an active family.',
  },
  {
    name: 'Luna',
    rescue: 'paws',
    createdBy: 'rescue.manager@pawsrescue.dev',
    type: 'cat',
    breed: 'Domestic Shorthair',
    gender: 'female',
    size: 'small',
    ageGroup: 'young',
    status: 'pending',
    shortDescription: 'A gentle tabby cat, currently under adoption review.',
  },
  {
    // Paws-owned so the rescue.manager persona can read it: adopted pets are
    // hidden from non-owning callers, which e2e archive-adopted-pet exercises.
    name: 'Max',
    rescue: 'paws',
    createdBy: 'rescue.manager@pawsrescue.dev',
    type: 'dog',
    breed: 'Jack Russell Terrier',
    gender: 'male',
    size: 'medium',
    ageGroup: 'senior',
    status: 'adopted',
    shortDescription: 'A senior terrier who has found his forever home.',
  },
  {
    name: 'Bella',
    rescue: 'happyTails',
    createdBy: 'maria@happytailsrescue.dev',
    type: 'dog',
    breed: 'Staffordshire Bull Terrier',
    gender: 'female',
    size: 'medium',
    ageGroup: 'adult',
    status: 'not_available',
    shortDescription: 'On hold pending a home check.',
  },
];

// Pets an adopter has favourited (the /favorites page and e2e read them back).
export const FAVORITES = [
  { adopter: 'john.smith@gmail.com', pet: 'Buddy' },
  { adopter: 'john.smith@gmail.com', pet: 'Luna' },
];

// Submitted by the adopter; `reviewedBy` (rescue staff) then starts the review
// so the rescue inbox has an under-review row. It is on Luna (the pet that is
// pending because of it) so Buddy stays open: an adopter with an application
// for a pet is redirected away from that pet's /apply form, which the e2e
// apply journeys use.
export const APPLICATIONS = [
  {
    adopter: 'john.smith@gmail.com',
    pet: 'Luna',
    reviewedBy: 'rescue.manager@pawsrescue.dev',
  },
];

// An enquiry the adopter opens about `pet`, then a back-and-forth with the
// rescue. Messages are only posted into a chat that has none yet.
export const ENQUIRIES = [
  {
    adopter: 'john.smith@gmail.com',
    pet: 'Buddy',
    messages: [
      {
        from: 'john.smith@gmail.com',
        content: "Hi! I'd love to find out more about adopting one of your dogs.",
      },
      {
        from: 'rescue.manager@pawsrescue.dev',
        content: 'Hello John, thanks for getting in touch. Do you have any pets at home already?',
      },
      {
        from: 'john.smith@gmail.com',
        content: 'No, just me and a secure garden. I work from home most days.',
      },
      {
        from: 'rescue.manager@pawsrescue.dev',
        content: 'That sounds ideal. Would you like to arrange a meet this weekend?',
      },
    ],
  },
];

// The "behaviour support" help articles the adopter check-in page links to
// (apps/client CheckInPage `BEHAVIOUR_HELP_ARTICLES`, same slugs). Created and
// published through the CMS API as the super admin. The copy is placeholder:
// the owner supplies the real text, and the seed never overwrites an article
// that already exists.
export const HELP_ARTICLES = [
  {
    slug: 'behaviour-support-settling-in',
    title: 'Settling in: the first few weeks',
    excerpt: 'What to expect while your new pet gets used to their home.',
    content:
      '<p>Placeholder: advice on the first few weeks at home will go here.</p>' +
      '<p>If you are worried, answer your check-in or message the rescue.</p>',
  },
  {
    slug: 'behaviour-support-home-alone',
    title: 'Helping your pet cope when left alone',
    excerpt: 'Small steps that help a pet who finds being alone hard.',
    content:
      '<p>Placeholder: advice on time alone and separation will go here.</p>' +
      '<p>If you are worried, answer your check-in or message the rescue.</p>',
  },
  {
    slug: 'behaviour-support-house-training',
    title: 'House training setbacks',
    excerpt: 'Why accidents happen after a move, and what helps.',
    content:
      '<p>Placeholder: advice on house training after adoption will go here.</p>' +
      '<p>If you are worried, answer your check-in or message the rescue.</p>',
  },
];

// The CMS keyword that groups the articles above into one category.
export const BEHAVIOUR_SUPPORT_KEYWORD = 'behaviour-support';
