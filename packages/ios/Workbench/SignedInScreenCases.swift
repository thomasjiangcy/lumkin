private func signedIn(
  lumkin: String = "lumkin.example.com", status: SignedInScreen.Status = .connected,
  signingOut: Bool = false, signOutFailed: Bool = false
) -> SignedInScreen {
  SignedInScreen(
    lumkin: lumkin, status: status, signingOut: signingOut, signOutFailed: signOutFailed,
    signOut: {}, forget: {})
}

let signedInScreen = [
  Case("SignedInScreen/connected", signedIn()),
  Case("SignedInScreen/checking", signedIn(status: .checking)),
  Case("SignedInScreen/unreachable", signedIn(status: .unreachable)),
  Case(
    "SignedInScreen/long-address",
    signedIn(lumkin: "lumkin.the-whole-family-at-home.example.com:8443")),
  Case("SignedInScreen/signing-out", signedIn(signingOut: true)),
  Case("SignedInScreen/sign-out-failed", signedIn(status: .unreachable, signOutFailed: true)),
]
