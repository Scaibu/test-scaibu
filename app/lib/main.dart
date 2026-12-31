import 'dart:convert';

// Keep compatibility with Flutter SDKs that still bundle Material widgets.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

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
      theme: ThemeData(colorSchemeSeed: Colors.deepPurple),
      home: const HomePage(),
    );
  }
}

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
  List<dynamic> slots = [];
  List<dynamic> bookings = [];
  bool busy = false;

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
        content: TextField(controller: controller),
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
    setState(() => apiOrigin = address);
    await load();
  }

  Future<dynamic> get(String path) async {
    final response = await http.get(
      Uri.parse('$apiOrigin$path'),
      headers: headers,
    );
    if (response.statusCode != 200) throw Exception(response.body);
    return jsonDecode(response.body);
  }

  Future<void> load() async {
    final customer = customerId;
    try {
      final loadedMe = await get('/me');
      final loadedGuides = await get('/guides');
      final loadedBookings = await get('/bookings');
      // The customer may have been switched while this was loading.
      if (!mounted || customer != customerId) return;
      setState(() {
        me = loadedMe as Map<String, dynamic>;
        guides = loadedGuides as List<dynamic>;
        bookings = loadedBookings as List<dynamic>;
      });
    } catch (error) {
      showMessage('Error');
    }
  }

  Future<void> loadSlots(String id) async {
    setState(() => guideId = id);
    try {
      final loadedSlots = await get('/guides/$id/slots');
      setState(() => slots = loadedSlots as List<dynamic>);
    } catch (error) {
      showMessage('Error');
    }
  }

  Future<void> book(String slotId) => send('/bookings', {'slotId': slotId});

  Future<void> cancel(String bookingId) => send('/bookings/$bookingId/cancel');

  // One money request at a time, so repeated taps do nothing.
  Future<void> send(String path, [Map<String, dynamic>? body]) async {
    if (busy) return;
    busy = true;
    try {
      final response = await http.post(
        Uri.parse('$apiOrigin$path'),
        headers: headers,
        body: body == null ? null : jsonEncode(body),
      );
      showMessage(
        response.statusCode < 300
            ? 'Done'
            : '${(jsonDecode(response.body) as Map)['message']}',
      );
    } catch (error) {
      showMessage('No reply from the server. Check your bookings before trying again.');
    }
    await load();
    if (guideId != null) await loadSlots(guideId!);
    busy = false;
  }

  void showMessage(String message) {
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Consultation Desk'),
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
            onChanged: (value) {
              setState(() => customerId = value!);
              load();
            },
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(8),
        children: [
          Text('Balance: ${me?['balancePaise']}'),
          const Text('Guides'),
          for (final guide in guides)
            Row(
              children: [
                SizedBox(width: 160, child: Text(guide['name'] as String)),
                SizedBox(
                  width: 180,
                  child: Text(guide['speciality'] as String),
                ),
                SizedBox(width: 80, child: Text('${guide['pricePaise']}')),
                TextButton(
                  onPressed: () => loadSlots(guide['id'] as String),
                  child: const Text('View'),
                ),
              ],
            ),
          if (guideId != null) Text('Slots $guideId'),
          Wrap(
            children: [
              for (final slot in slots)
                GestureDetector(
                  onTap: () => book(slot['id'] as String),
                  child: Padding(
                    padding: const EdgeInsets.all(4),
                    child: Text(
                      '${slot['startsAt']} ${slot['available']}',
                      style: const TextStyle(
                        fontSize: 10,
                        color: Color(0xFFBDBDBD),
                      ),
                    ),
                  ),
                ),
            ],
          ),
          const Text('Bookings'),
          for (final booking in bookings)
            Row(
              children: [
                SizedBox(
                  width: 160,
                  child: Text(booking['guideName'] as String),
                ),
                SizedBox(width: 220, child: Text('${booking['startsAt']}')),
                SizedBox(width: 80, child: Text('${booking['pricePaise']}')),
                SizedBox(width: 80, child: Text(booking['status'] as String)),
                TextButton(
                  onPressed: () => cancel(booking['id'] as String),
                  child: const Text('Cancel', style: TextStyle(fontSize: 10)),
                ),
              ],
            ),
        ],
      ),
    );
  }
}
