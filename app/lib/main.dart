import 'dart:convert';

// Keep compatibility with Flutter SDKs that still bundle Material widgets.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const requestTimeout = Duration(seconds: 20);

void main() => runApp(const ConsultationApp());

const defaultApiOrigin = String.fromEnvironment(
  'API_ORIGIN',
  defaultValue: 'http://127.0.0.1:8080',
);

class ConsultationApp extends StatelessWidget {
  const ConsultationApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Consultation Desk',
      // Large text and full-size tap targets, on phones and desktop alike.
      theme: ThemeData(
        colorSchemeSeed: Colors.deepPurple,
        visualDensity: VisualDensity.standard,
        materialTapTargetSize: MaterialTapTargetSize.padded,
        textTheme: const TextTheme(
          bodyMedium: TextStyle(fontSize: 16),
          labelLarge: TextStyle(fontSize: 16),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(minimumSize: const Size(64, 48)),
        ),
        outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(minimumSize: const Size(64, 48)),
        ),
      ),
      home: const HomePage(),
    );
  }
}

String rupees(num paise) {
  final value = paise.abs().toInt();
  final whole = '${value ~/ 100}';
  // Indian grouping: the last three digits, then pairs.
  final grouped = whole.length <= 3
      ? whole
      : '${whole.substring(0, whole.length - 3).replaceAll(RegExp(r'\B(?=(\d\d)+$)'), ',')},${whole.substring(whole.length - 3)}';
  final rest = value % 100 == 0
      ? ''
      : '.${(value % 100).toString().padLeft(2, '0')}';
  return '${paise < 0 ? '-' : ''}₹$grouped$rest';
}

// India has no daylight saving, so a fixed offset is exact.
String ist(String value) {
  final t = DateTime.parse(
    value,
  ).toUtc().add(const Duration(hours: 5, minutes: 30));
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  final hour = t.hour % 12 == 0 ? 12 : t.hour % 12;
  final minute = t.minute.toString().padLeft(2, '0');
  return '${days[t.weekday - 1]} ${t.day} ${months[t.month - 1]} ${t.year}, '
      '$hour:$minute ${t.hour < 12 ? 'AM' : 'PM'} IST';
}

const entryNames = {
  'recharge': 'Money added',
  'booking': 'Session booked',
  'refund': 'Refund',
  'adjustment': 'Balance correction',
};

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  String apiOrigin = defaultApiOrigin;
  String customerId = 'asha';
  String? guideId;
  Map<String, dynamic>? me;
  List<dynamic> guides = [];
  List<dynamic>? slots;
  List<dynamic> bookings = [];
  List<dynamic> entries = [];
  String? error;
  bool busy = false;
  int latest = 0;

  Map<String, String> get headers => {
    'x-customer-id': customerId,
    'content-type': 'application/json',
  };

  @override
  void initState() {
    super.initState();
    start();
  }

  Future<void> start() async {
    final preferences = await SharedPreferences.getInstance();
    apiOrigin = preferences.getString('apiOrigin') ?? defaultApiOrigin;
    await load();
  }

  // Lets a tester point an installed APK at another copy of the API.
  Future<void> changeServer() async {
    final controller = TextEditingController(text: apiOrigin);
    final address = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Server address'),
        content: TextField(
          controller: controller,
          decoration: const InputDecoration(labelText: 'API address'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, defaultApiOrigin),
            child: const Text('Use default'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, controller.text.trim()),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (address == null || address.isEmpty) return;
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString('apiOrigin', address);
    setState(() {
      apiOrigin = address;
      me = null;
    });
    await load();
  }

  Future<dynamic> get(String path) async {
    final response = await http
        .get(Uri.parse('$apiOrigin$path'), headers: headers)
        .timeout(requestTimeout);
    if (response.statusCode != 200) throw Exception(response.body);
    return jsonDecode(response.body);
  }

  Future<void> load() async {
    // Replies to an older request (another customer or guide) are dropped.
    final request = ++latest;
    setState(() => error = null);
    try {
      final results = await Future.wait([
        get('/me'),
        get('/guides'),
        get('/bookings'),
        get('/ledger'),
        if (guideId != null) get('/guides/$guideId/slots'),
      ]);
      if (!mounted || request != latest) return;
      setState(() {
        me = results[0] as Map<String, dynamic>;
        guides = results[1] as List<dynamic>;
        bookings = results[2] as List<dynamic>;
        entries = results[3] as List<dynamic>;
        if (results.length > 4) slots = results[4] as List<dynamic>;
      });
    } catch (_) {
      if (!mounted || request != latest) return;
      setState(() => error = 'Could not reach the server.');
    }
  }

  void showSlots(String id) {
    setState(() {
      guideId = id;
      slots = null;
    });
    load();
  }

  Future<bool> confirm(String title, String details, String action) async {
    final answer = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(details),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(action),
          ),
        ],
      ),
    );
    return answer ?? false;
  }

  Future<void> book(Map<String, dynamic> guide, dynamic slot) async {
    final price = guide['pricePaise'] as int;
    final agreed = await confirm(
      'Book this session?',
      'Guide: ${guide['name']}\nTime: ${ist(slot['startsAt'] as String)}\n'
          'Amount: ${rupees(price)} from your wallet',
      'Book',
    );
    if (!agreed) return;
    await send('/bookings', {
      'slotId': slot['id'],
      'expectedPricePaise': price,
    });
  }

  Future<void> cancel(dynamic booking) async {
    final agreed = await confirm(
      'Cancel this booking?',
      'Guide: ${booking['guideName']}\n'
          'Time: ${ist(booking['startsAt'] as String)}\n'
          'Refund: ${rupees(booking['pricePaise'] as int)} to your wallet',
      'Cancel booking',
    );
    if (!agreed) return;
    await send('/bookings/${booking['id']}/cancel');
  }

  Future<void> reschedule(dynamic booking) async {
    if (busy) return;
    setState(() => busy = true);
    List<dynamic>? open;
    try {
      final all = await get('/guides/${booking['guideId']}/slots');
      open = (all as List<dynamic>)
          .where((s) => s['available'] == true)
          .toList();
    } catch (_) {
      showMessage('Could not load slots. Please try again.');
    }
    if (!mounted) return;
    setState(() => busy = false);
    if (open == null) return;
    final slot = await showDialog<dynamic>(
      context: context,
      builder: (context) => SimpleDialog(
        title: Text('Move session with ${booking['guideName']}'),
        children: [
          if (open!.isEmpty)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Text('No other slots are free right now.'),
            ),
          for (final s in open)
            SimpleDialogOption(
              padding: const EdgeInsets.all(16),
              onPressed: () => Navigator.pop(context, s),
              child: Text(ist(s['startsAt'] as String)),
            ),
          SimpleDialogOption(
            padding: const EdgeInsets.all(16),
            onPressed: () => Navigator.pop(context),
            child: const Text('Go back'),
          ),
        ],
      ),
    );
    if (slot == null || !mounted) return;
    final agreed = await confirm(
      'Move this session?',
      'Guide: ${booking['guideName']}\n'
          'From: ${ist(booking['startsAt'] as String)}\n'
          'To: ${ist(slot['startsAt'] as String)}\n'
          'Amount: no extra charge. You keep the ${rupees(booking['pricePaise'] as int)} you paid.\n'
          'Moves left after this one: ${(booking['movesLeft'] as int) - 1}',
      'Move',
    );
    if (!agreed) return;
    await send('/bookings/${booking['id']}/reschedule', {'slotId': slot['id']});
  }

  // One money request at a time, so repeated taps do nothing.
  Future<void> send(String path, [Map<String, dynamic>? body]) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final response = await http
          .post(
            Uri.parse('$apiOrigin$path'),
            headers: headers,
            body: body == null ? null : jsonEncode(body),
          )
          .timeout(requestTimeout);
      showMessage(
        response.statusCode < 300
            ? 'Done'
            : '${(jsonDecode(response.body) as Map)['message']}',
      );
    } catch (_) {
      showMessage(
        'No reply from the server. Check your bookings before trying again.',
      );
    }
    if (!mounted) return;
    setState(() => busy = false);
    await load();
  }

  void showMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Widget heading(String text) => Padding(
    padding: const EdgeInsets.only(top: 24, bottom: 8),
    child: Text(text, style: Theme.of(context).textTheme.titleLarge),
  );

  Widget card(List<Widget> children) => Card(
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 8,
        children: children,
      ),
    ),
  );

  List<Widget> content() {
    final guide = guides
        .cast<Map<String, dynamic>>()
        .where((g) => g['id'] == guideId)
        .firstOrNull;
    return [
      Text(
        'Wallet balance: ${rupees(me!['balancePaise'] as int)}',
        style: Theme.of(context).textTheme.headlineSmall,
      ),
      heading('Guides'),
      if (guides.isEmpty) const Text('No guides yet.'),
      for (final g in guides)
        card([
          Text('${g['name']} · ${g['speciality']}'),
          Text('${rupees(g['pricePaise'] as int)} per session'),
          OutlinedButton(
            onPressed: () => showSlots(g['id'] as String),
            child: const Text('View slots'),
          ),
        ]),
      if (guide != null) ...[
        heading('Slots with ${guide['name']}'),
        if (slots == null)
          const Center(child: CircularProgressIndicator())
        else if (slots!.isEmpty)
          const Text('No upcoming slots.')
        else
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final slot in slots!)
                FilledButton.tonal(
                  // A disabled button is greyed out and cannot be pressed.
                  onPressed: slot['available'] == true && !busy
                      ? () => book(guide, slot)
                      : null,
                  child: Text(
                    '${ist(slot['startsAt'] as String)}'
                    '${slot['available'] == true ? '' : ' · Taken'}',
                  ),
                ),
            ],
          ),
      ],
      heading('Your bookings'),
      if (bookings.isEmpty) const Text('No bookings yet.'),
      for (final booking in bookings) bookingCard(booking),
      heading('Wallet history'),
      if (entries.isEmpty) const Text('No wallet entries yet.'),
      for (final entry in entries.reversed)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(entryNames[entry['type']] ?? '${entry['type']}'),
          subtitle: Text(ist(entry['createdAt'] as String)),
          trailing: Text(
            rupees(entry['amountPaise'] as int),
            style: const TextStyle(fontSize: 16),
          ),
        ),
    ];
  }

  Widget bookingCard(dynamic booking) => card([
    Text('${booking['guideName']} · ${booking['status']}'),
    Text(ist(booking['startsAt'] as String)),
    Text('Paid ${rupees(booking['pricePaise'] as int)}'),
    if (booking['previousStartsAt'] != null)
      Text('Moved from ${ist(booking['previousStartsAt'] as String)}'),
    if (booking['status'] == 'booked')
      Text(
        booking['canCancel'] == true
            ? 'Cancel for a full refund, or move at no charge, until '
                  '${ist(booking['changeableUntil'] as String)}. '
                  'Moves left: ${booking['movesLeft']}.'
            : 'Starts in less than two hours, so it can no longer be changed.',
      ),
    if (booking['canReschedule'] == true)
      FilledButton.tonal(
        onPressed: busy ? null : () => reschedule(booking),
        child: const Text('Move to another time'),
      ),
    if (booking['canCancel'] == true)
      OutlinedButton(
        onPressed: busy ? null : () => cancel(booking),
        child: const Text('Cancel'),
      ),
  ]);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Consultation Desk', style: TextStyle(fontSize: 18)),
        actions: [
          IconButton(
            tooltip: 'Server address',
            onPressed: changeServer,
            icon: const Icon(Icons.settings),
          ),
          DropdownButton<String>(
            value: customerId,
            items: const [
              DropdownMenuItem(value: 'asha', child: Text('Asha')),
              DropdownMenuItem(value: 'ravi', child: Text('Ravi')),
            ],
            onChanged: busy
                ? null
                : (value) {
                    setState(() {
                      customerId = value!;
                      me = null;
                    });
                    load();
                  },
          ),
          const SizedBox(width: 12),
        ],
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              if (busy) const LinearProgressIndicator(),
              if (error != null)
                card([
                  Text(error!),
                  FilledButton(onPressed: load, child: const Text('Try again')),
                ]),
              if (me != null)
                ...content()
              else if (error == null)
                const Center(child: CircularProgressIndicator()),
            ],
          ),
        ),
      ),
    );
  }
}
