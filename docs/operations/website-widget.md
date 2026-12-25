# Website widget: a guide for rescues

How a rescue shows its adoptable pets on its own website, and what to check when it does not work (audience: rescue staff, whoever looks after their website, and support).

The widget is a small list of your pets. It updates itself: you manage your pets here, and your
website follows. Each pet links to its page on Adopt Don't Shop, where people can apply.

## Add it to your website

You need to be an admin of a verified rescue.

1. In the rescue app, open **Settings**, then **Website Widget**.
2. Tick **Show our pets on our own website**.
3. Press **Copy code**.
4. Paste the code into the page where you want your pets to appear. In most website builders this
   goes in a block called "Custom HTML", "Embed" or "Code".

The code looks like this, with your own rescue's id in it:

```html
<script src="https://adoptdontshop.app/embed/v1/widget.js" async></script>
<ads-pets data-rescue="your-rescue-id"></ads-pets>
```

The code contains nothing secret. You only need to paste it once: changing your pets or your colours
does not change the code.

## What it shows

- Up to 12 of your pets that are **available**. Pets that are pending, adopted, on hold or archived
  are left out.
- A photo, the pet's name, breed, type, age, size and short description.
- Changes can take about 5 minutes to reach your website, because the list is cached.

The widget sets no cookies and stores nothing in your visitors' browsers.

## Change the colours

On the same page, under **Colours**, pick a main colour, a background and a text colour. The preview
changes as you pick. Press **Save colours** when you are happy.

You will see a warning if a choice is hard to read:

- **Text on background**: the widget uses the standard text and background colours until you pick two
  with more contrast.
- **Main colour on background**: links use your text colour instead.

The font, layout and card design cannot be changed.

## If it does not work

| What you see                                       | What to check                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing at all                                     | Is **Show our pets on our own website** ticked? Is your rescue still verified? Were both lines of the code pasted? Wait 5 minutes after switching it on. |
| The code itself appears as text                    | It was pasted into a normal text block. Use a "Custom HTML", "Embed" or "Code" block.                                                                    |
| Nothing, and your website builder is free or basic | Some plans remove scripts from pages. Ask the website builder whether yours allows custom code.                                                          |
| "No pets are available for adoption right now"     | None of your pets are marked as available.                                                                                                               |
| "Sorry, we could not load the pets"                | Reload the page after a minute. If it stays, your website may block it: see the next section.                                                            |
| A pet is missing or out of date                    | Check the pet's status in the rescue app, then wait 5 minutes and reload.                                                                                |
| Photos are missing                                 | Your website may block images from other sites: see the next section.                                                                                    |

## If your website has a Content Security Policy

Some websites send a Content Security Policy (CSP), a list of the other sites a page may use. If yours
does, whoever looks after it needs to add these to the existing lines:

```text
script-src  https://adoptdontshop.app;
connect-src https://adoptdontshop.app;
img-src     https://adoptdontshop.app;
```

- `script-src` loads the widget, `connect-src` loads your list of pets, `img-src` loads their photos.
- If your page has no `connect-src` or `img-src` line, add to `default-src` instead, if there is one.
- If you imported pets with photos hosted elsewhere, add those sites to `img-src` as well.
- Nothing needs adding to `style-src`, and `'unsafe-inline'` is not needed.

## For engineers

- The script: [`packages/lib.embed-widget`](../../packages/lib.embed-widget/README.md).
- The list of pets: `services/gateway/src/routes/widget-feed.ts`. It answers 404 when the rescue is
  unknown, unverified or has the widget off, and the widget then shows nothing.
- The address in the code comes from the gateway's `FRONTEND_URL`
  (see the [environment reference](../env-reference.md)).
- The end-to-end test: `e2e/tests/rescue/website-widget.spec.ts`.
