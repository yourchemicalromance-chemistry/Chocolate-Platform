export type RemovalConfirmationButton = {
  text: string;
  style?: 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
};

type ShowRemovalConfirmation = (
  title: string,
  message: string,
  buttons: RemovalConfirmationButton[],
) => void;

export function requestDiscoveryRemovalConfirmation(
  showConfirmation: ShowRemovalConfirmation,
  removeProfile: () => Promise<void>,
  onSuccess: () => void,
  onFailure: (error: unknown) => void,
) {
  showConfirmation('Remove this profile from your discovery feed?', "You won't see this profile in your discovery feed again.", [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Remove Profile',
      style: 'destructive',
      onPress: async () => {
        try {
          await removeProfile();
          onSuccess();
        } catch (error) {
          onFailure(error);
        }
      },
    },
  ]);
}

export function filterPassedProfiles<T extends { id: string }>(profiles: readonly T[], passedProfileIds: readonly string[]): T[] {
  const passed = new Set(passedProfileIds);
  return profiles.filter(profile => !passed.has(profile.id));
}
