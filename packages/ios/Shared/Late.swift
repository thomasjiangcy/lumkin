@propertyWrapper
struct Late<Value> {
  private let read: () -> Value

  init(wrappedValue: @autoclosure @escaping () -> Value) { read = wrappedValue }

  var wrappedValue: Value { read() }
}
