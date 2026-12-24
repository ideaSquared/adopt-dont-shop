import { AgreementTemplateFormSchema, renderAgreementText } from './adoption-agreement';

const valid = { title: 'Adoption agreement', body: 'I will care for {{pet_name}}.' };

const messagesFor = (input: { title: string; body: string }, field: 'title' | 'body') => {
  const result = AgreementTemplateFormSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.filter((issue) => issue.path[0] === field).map((issue) => issue.message);
};

describe('AgreementTemplateFormSchema', () => {
  it('accepts every known merge field and trims the title', () => {
    const result = AgreementTemplateFormSchema.parse({
      title: '  Agreement for {{pet_name}}  ',
      body: '{{adopter_name}} adopts {{pet_name}} from {{rescue_name}}.',
    });
    expect(result.title).toBe('Agreement for {{pet_name}}');
  });

  it('stores one kind of line ending', () => {
    expect(
      AgreementTemplateFormSchema.parse({ ...valid, body: 'One\r\n\r\nTwo\rThree' }).body
    ).toBe('One\n\nTwo\nThree');
  });

  it('asks for a title and text when they are blank', () => {
    expect(messagesFor({ title: '  ', body: ' \n ' }, 'title')).toEqual(['Enter a title']);
    expect(messagesFor({ title: '  ', body: ' \n ' }, 'body')).toEqual([
      'Enter the agreement text',
    ]);
  });

  it('allows text at the limit and rejects one character more', () => {
    expect(messagesFor({ title: 'a'.repeat(200), body: 'b'.repeat(20_000) }, 'title')).toEqual([]);
    expect(messagesFor({ title: 'a'.repeat(200), body: 'b'.repeat(20_000) }, 'body')).toEqual([]);
    expect(messagesFor({ ...valid, title: 'a'.repeat(201) }, 'title')).toEqual([
      'Title must be 200 characters or fewer',
    ]);
    expect(messagesFor({ ...valid, body: 'b'.repeat(20_001) }, 'body')).toEqual([
      'Agreement text must be 20,000 characters or fewer',
    ]);
  });

  it.each(['{{owner_name}}', '{{ pet_name }}', '{{pet_name', 'pet_name}}'])(
    'rejects the unknown or broken merge field %s',
    (field) => {
      const [message] = messagesFor({ ...valid, body: `Hello ${field}` }, 'body');
      expect(message).toMatch(/merge field/i);
      expect(message).toContain('{{adopter_name}}');
    }
  );

  it('reports a bad merge field in the title against the title', () => {
    expect(messagesFor({ ...valid, title: 'For {{dog}}' }, 'title')).toHaveLength(1);
    expect(messagesFor({ ...valid, title: 'For {{dog}}' }, 'body')).toEqual([]);
  });

  // The signed PDF font cannot draw these, so signing would fail for every adopter.
  it('names the characters the signed PDF cannot show', () => {
    const [message] = messagesFor({ ...valid, body: 'Thank you 🐶 🐶 王芳' }, 'body');
    expect(message).toContain('🐶 王 芳');
  });

  it('accepts accents, curly quotes, dashes and the pound and euro signs', () => {
    expect(messagesFor({ ...valid, body: 'Zoë’s “fee” – £50 or €60' }, 'body')).toEqual([]);
  });

  it.each(['Croeso i’r cŵn', 'Umowa adopcyjna Łucji', 'Nguyễn', 'Συμφωνία', 'Договор'])(
    'accepts the letters in %s',
    (body) => {
      expect(messagesFor({ ...valid, body }, 'body')).toEqual([]);
    }
  );

  it('accepts an accent typed as a separate combining mark', () => {
    expect(messagesFor({ ...valid, body: 'Zoe\u0308' }, 'body')).toEqual([]);
  });
});

describe('renderAgreementText', () => {
  const values = {
    adopter_name: 'Sam Taylor',
    pet_name: 'Biscuit',
    rescue_name: 'Happy Paws Rescue',
  };

  it('splits headings and paragraphs on blank lines and fills the merge fields', () => {
    expect(
      renderAgreementText('# Caring for {{pet_name}}\n\nI, {{adopter_name}},\nagree.\n\n\n', values)
    ).toEqual([
      { kind: 'heading', text: 'Caring for Biscuit' },
      { kind: 'paragraph', text: 'I, Sam Taylor,\nagree.' },
    ]);
  });

  it('does not expand a merge field typed into a name', () => {
    expect(
      renderAgreementText('{{adopter_name}}', { ...values, adopter_name: '{{pet_name}}' })
    ).toEqual([{ kind: 'paragraph', text: '{{pet_name}}' }]);
  });
});
