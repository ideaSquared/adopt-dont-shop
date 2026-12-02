import React, { useId } from 'react';
import { Card, CardContent, CardHeader } from '@adopt-dont-shop/lib.components';

type PageSectionProps = {
  title: React.ReactNode;
  /** One-line subtitle shown under the title. */
  description?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * The standard titled block on a rescue page: a Card with a divided header
 * (h2 title + optional subtitle) above the content.
 */
const PageSection: React.FC<PageSectionProps> = ({ title, description, children }) => {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card bordered padding="md">
        <CardHeader bordered>
          <h2 id={headingId}>{title}</h2>
          {description && <p>{description}</p>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  );
};

export default PageSection;
