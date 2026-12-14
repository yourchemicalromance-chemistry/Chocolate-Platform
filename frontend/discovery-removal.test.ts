import { describe, expect, it, vi } from 'vitest';
import { filterPassedProfiles, requestDiscoveryRemovalConfirmation, type RemovalConfirmationButton } from './discovery-removal';

function confirmationHarness() {
  let buttons: RemovalConfirmationButton[] = [];
  let title = '';
  let message = '';
  const showConfirmation = vi.fn((nextTitle: string, nextMessage: string, nextButtons: RemovalConfirmationButton[]) => {
    title = nextTitle;
    message = nextMessage;
    buttons = nextButtons;
  });
  return { showConfirmation, buttons: () => buttons, title: () => title, message: () => message };
}

describe('discovery profile removal', () => {
  it('shows the requested confirmation and Cancel does not invoke Pass', async () => {
    const dialog = confirmationHarness();
    const removeProfile = vi.fn(async () => undefined);
    const onSuccess = vi.fn();
    const onFailure = vi.fn();

    requestDiscoveryRemovalConfirmation(dialog.showConfirmation, removeProfile, onSuccess, onFailure);

    expect(dialog.title()).toBe('Remove this profile from your discovery feed?');
    expect(dialog.message()).toBe("You won't see this profile in your discovery feed again.");
    expect(dialog.buttons().map(button => button.text)).toEqual(['Cancel', 'Remove Profile']);
    expect(dialog.buttons()[0].onPress).toBeUndefined();
    expect(removeProfile).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('invokes Pass exactly once after confirmation and signals success', async () => {
    const dialog = confirmationHarness();
    const removeProfile = vi.fn(async () => undefined);
    const onSuccess = vi.fn();

    requestDiscoveryRemovalConfirmation(dialog.showConfirmation, removeProfile, onSuccess, vi.fn());
    await dialog.buttons()[1].onPress?.();

    expect(removeProfile).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('does not report removal success when Pass fails', async () => {
    const dialog = confirmationHarness();
    const failure = new Error('Profile is not available.');
    const removeProfile = vi.fn(async () => { throw failure; });
    const onSuccess = vi.fn();
    const onFailure = vi.fn();

    requestDiscoveryRemovalConfirmation(dialog.showConfirmation, removeProfile, onSuccess, onFailure);
    await dialog.buttons()[1].onPress?.();

    expect(removeProfile).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledWith(failure);
  });

  it('removes only the passed profile and preserves the order of unrelated profiles', () => {
    const profiles = [{ id: 'first' }, { id: 'passed' }, { id: 'next' }, { id: 'last' }];

    expect(filterPassedProfiles(profiles, ['passed'])).toEqual([
      { id: 'first' }, { id: 'next' }, { id: 'last' },
    ]);
  });
});
