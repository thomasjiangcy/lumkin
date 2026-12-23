import Accessibility

func announce(_ words: String) {
  AccessibilityNotification.Announcement(words).post()
}
