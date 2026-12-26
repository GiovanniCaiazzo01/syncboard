import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

/** One person on one device: their own cookies, storage and network. */
export class Person {
  readonly context: BrowserContext;
  page: Page;

  constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
  }

  static async arrive(browser: Browser, name: string, path = '/'): Promise<Person> {
    const context = await browser.newContext();
    const person = new Person(context, await context.newPage());
    await person.page.goto(path);
    await person.page.getByLabel('Your name').fill(name);
    await person.page.getByRole('button', { name: 'Continue as guest' }).click();
    await person.page.waitForURL(/\/w\//);
    await person.expectStatus('synced');
    return person;
  }

  async invite(): Promise<string> {
    await this.page.getByRole('button', { name: 'Members and invites' }).click();
    await this.page.getByRole('button', { name: 'Create invite link' }).click();
    const url = await this.page.getByLabel('Invite link').inputValue();
    await this.page.keyboard.press('Escape');
    return new URL(url).pathname;
  }

  async expectStatus(...status: string[]): Promise<void> {
    await expect(this.page.getByTestId('sync-status')).toHaveAttribute(
      'data-status',
      new RegExp(`^(${status.join('|')})$`),
      // Covers a full reconnection backoff.
      { timeout: 25_000 },
    );
  }

  /** Cuts the network, and waits until the app has noticed. */
  async goOffline(): Promise<void> {
    await this.context.setOffline(true);
    // Browsers keep open sockets alive in offline mode, so end this one too.
    await this.page.getByRole('button', { name: 'Search' }).click();
    await this.page.getByRole('option', { name: 'Work offline' }).click();
    await this.expectStatus('offline', 'saved_locally');
  }

  async goOnline(): Promise<void> {
    await this.context.setOffline(false);
    // After a reload the app no longer simulates being offline: it just reconnects.
    await this.page.getByRole('button', { name: 'Search' }).click();
    const online = this.page.getByRole('option', { name: 'Go back online' });
    if (await online.isVisible()) await online.click();
    else await this.page.keyboard.press('Escape');
    await this.expectStatus('synced');
  }

  /** Waits until the app can start without a network. */
  async installed(): Promise<void> {
    await this.page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
  }

  column = (name: string): Locator => this.page.getByRole('region', { name });
  task = (title: string): Locator => this.page.getByRole('button', { name: title, exact: true });

  async addTask(title: string, column = 'Todo'): Promise<void> {
    const field = this.page.getByLabel(`New task in ${column}`);
    await field.fill(title);
    await field.press('Enter');
    await expect(
      this.column(column).getByRole('button', { name: title, exact: true }),
    ).toBeVisible();
  }

  async moveTask(title: string, to: string): Promise<void> {
    await this.task(title).hover();
    await this.page.getByRole('button', { name: `Actions for ${title}` }).click();
    await this.page.getByRole('menuitem', { name: to }).click();
    await expect(this.column(to).getByRole('button', { name: title, exact: true })).toBeVisible();
  }

  async renameTask(title: string, to: string): Promise<void> {
    await this.task(title).click();
    await this.page.getByLabel('Task title').fill(to);
    await this.page.getByLabel('Task title').press('Enter');
    await this.page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(this.task(to)).toBeVisible();
  }

  get content(): Locator {
    return this.page.getByLabel('Document content');
  }

  async createDocument(title: string, text: string): Promise<void> {
    await this.page.getByRole('button', { name: 'New document' }).click();
    await this.page.getByLabel('Document title').fill(title);
    await this.page.getByLabel('Document title').press('Enter');
    await this.content.click();
    await this.page.keyboard.type(text);
  }

  openDocument = (title: string) => this.page.getByRole('link', { name: title }).click();
  openBoard = () => this.page.getByRole('link', { name: 'Board' }).click();

  async typeAt(edge: 'start' | 'end', text: string): Promise<void> {
    await this.content.click();
    // ProseMirror puts its own selection back shortly after focus, which can undo
    // a key pressed faster than any person could. So check before typing.
    await expect(async () => {
      await this.page.keyboard.press(edge === 'start' ? 'ControlOrMeta+Home' : 'ControlOrMeta+End');
      await this.page.waitForTimeout(80);
      const caret = await this.content.evaluate((element) => {
        const before = document.createRange();
        const selection = getSelection()!;
        before.setStart(element, 0);
        before.setEnd(selection.focusNode!, selection.focusOffset);
        return { at: before.toString().length, length: element.textContent.length };
      });
      expect(caret.at).toBe(edge === 'start' ? 0 : caret.length);
    }).toPass();
    await this.page.keyboard.type(text);
  }
}

export async function team(browser: Browser): Promise<[Person, Person, string]> {
  const alice = await Person.arrive(browser, 'Alice');
  const invite = await alice.invite();
  return [alice, await Person.arrive(browser, 'Bob', invite), invite];
}
