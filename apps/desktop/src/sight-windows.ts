// Windows' half of sight.ts, in the PowerShell and the .NET that come with
// every Windows 10 and 11. All in the screen's real pixels. Windows and their
// parts come from UI Automation, which asks for no permission; words in a
// picture from Windows' own reader, on the computer.
// Only what C# 5 knows: Windows' own compiler is that old.
const SEER = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Text;

public static class Sight {
  delegate bool Each(IntPtr window, IntPtr more);
  [StructLayout(LayoutKind.Sequential)] struct Box { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Box box);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int what);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out Box value, int size);

  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
  static readonly Dictionary<int, string> Names = new Dictionary<int, string>();
  static readonly Dictionary<int, string> Paths = new Dictionary<int, string>();
  public static int App;

  /** Before the first question: every size is then the screen's own. */
  public static void Start(int app) {
    App = app;
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
    SetProcessDPIAware();
  }

  sealed class Window { public IntPtr Handle; public int Process; public string Title; public Rect At; }

  static string TextOf(IntPtr window, bool kind) {
    StringBuilder text = new StringBuilder(512);
    if (kind) GetClassName(window, text, text.Capacity); else GetWindowText(window, text, text.Capacity);
    return text.ToString();
  }

  static string NameOf(Window window) {
    string name;
    if (!Names.TryGetValue(window.Process, out name)) {
      try {
        using (Process process = Process.GetProcessById(window.Process)) {
          name = process.ProcessName;
          // A program that runs as administrator doesn't say more.
          try { Paths[window.Process] = process.MainModule.FileName; string said = process.MainModule.FileVersionInfo.FileDescription; if (!string.IsNullOrWhiteSpace(said)) name = said.Trim(); } catch (Exception) { }
        }
      } catch (Exception) { name = ""; }
      // Notepad calls itself "Notepad.exe".
      if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name = name.Substring(0, name.Length - 4);
      Names[window.Process] = name;
    }
    // Apps from the Store share one host; their own name ends the title.
    if (name != "Application Frame Host") return name;
    int cut = window.Title.LastIndexOf(" - ");
    return cut < 0 ? window.Title : window.Title.Substring(cut + 3);
  }

  static List<Window> Windows() {
    List<Window> all = new List<Window>();
    EnumWindows(delegate(IntPtr handle, IntPtr more) {
      if (!IsWindowVisible(handle) || IsIconic(handle)) return true;
      int hidden;
      if (DwmGetWindowAttribute(handle, 14, out hidden, 4) == 0 && hidden != 0) return true;
      int style = GetWindowLong(handle, -20), process;
      GetWindowThreadProcessId(handle, out process);
      // What this app holds over the others, and what lets every press through.
      if ((process == App && (style & 0x8) != 0) || (style & 0x20) != 0) return true;
      string kind = TextOf(handle, true);
      if (kind == "Progman" || kind == "WorkerW" || kind == "Shell_TrayWnd" || kind == "Shell_SecondaryTrayWnd") return true;
      Box box;
      if (DwmGetWindowAttribute(handle, 9, out box, 16) != 0 && !GetWindowRect(handle, out box)) return true;
      if (box.Right - box.Left < 40 || box.Bottom - box.Top < 30) return true;
      all.Add(new Window { Handle = handle, Process = process, Title = TextOf(handle, false), At = new Rect(box.Left, box.Top, box.Right - box.Left, box.Bottom - box.Top) });
      return true;
    }, IntPtr.Zero);
    return all;
  }

  static readonly Dictionary<string, Stopwatch> Waits = new Dictionary<string, Stopwatch>();

  /**
   * Chrome, Edge and their like describe a page only from the first question on: until then there is their own frame and
   * nothing in it. True while the page is still to come, and never for longer than one takes. Their small windows, which
   * belong to a large one (4), have none.
   */
  static bool Soon(Window window) {
    if (!TextOf(window.Handle, true).StartsWith("Chrome_WidgetWin_", StringComparison.Ordinal) || GetWindow(window.Handle, 4) != IntPtr.Zero) return false;
    string page = window.Handle + " " + window.Title;
    Stopwatch waits;
    if (Waits.TryGetValue(page, out waits) && (waits == null || waits.ElapsedMilliseconds > 2000)) return false;
    try {
      if (AutomationElement.FromHandle(window.Handle).FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)) != null) { Waits[page] = null; return false; }
    } catch (Exception) { return false; }
    if (waits == null) Waits[page] = Stopwatch.StartNew();
    return true;
  }

  static Dictionary<string, object> Said(Rect at) {
    Dictionary<string, object> said = new Dictionary<string, object>();
    said["x"] = at.X; said["y"] = at.Y; said["width"] = at.Width; said["height"] = at.Height;
    return said;
  }

  static Dictionary<string, object> Said(Window window) {
    Dictionary<string, object> said = Said(window.At);
    said["id"] = window.Handle.ToInt64(); said["app"] = NameOf(window); said["title"] = window.Title;
    string path;
    if (Paths.TryGetValue(window.Process, out path)) said["path"] = path;
    return said;
  }

  static bool Usable(Rect at) { return !at.IsEmpty && at.Width > 0 && at.Height > 0 && !double.IsInfinity(at.Width) && !double.IsInfinity(at.X); }

  static CacheRequest Asks(bool words) {
    CacheRequest asks = new CacheRequest();
    asks.Add(AutomationElement.BoundingRectangleProperty);
    asks.Add(AutomationElement.NameProperty);
    asks.Add(AutomationElement.IsPasswordProperty);
    asks.Add(AutomationElement.ControlTypeProperty);
    if (words) {
      asks.Add(AutomationElement.IsOffscreenProperty);
    }
    return asks;
  }

  static AutomationElementCollection Inside(AutomationElement element, CacheRequest asks) {
    using (asks.Activate()) return element.FindAll(TreeScope.Children, Condition.TrueCondition);
  }

  // With one column it is a list.
  static bool IsTable(AutomationElement element, ControlType kind) {
    if (kind != ControlType.Table && kind != ControlType.DataGrid) return false;
    object grid;
    try { return element.TryGetCurrentPattern(GridPattern.Pattern, out grid) && ((GridPattern)grid).Current.ColumnCount > 1; }
    catch (Exception) { return false; }
  }

  /**
   * From a part to the smallest one in it under the spot. A browser lays empty parts as large as its window over the
   * page, so a way that ends without any name is left for the next one; the first way holds where none has a name. A
   * field to write in often has no name, and stays though a named box around it lies beside it. True: this is the way.
   */
  static bool Down(AutomationElement element, Rect view, Point spot, CacheRequest asks, Stopwatch time, List<object> chain, int step) {
    if (step >= 60 || time.ElapsedMilliseconds >= 700) return true;
    List<AutomationElement> here = new List<AutomationElement>();
    foreach (AutomationElement child in Inside(element, asks)) {
      Rect at = child.Cached.BoundingRectangle;
      if (!Usable(at) || !at.Contains(spot)) continue;
      int before = 0;
      while (before < here.Count && here[before].Cached.BoundingRectangle.Width * here[before].Cached.BoundingRectangle.Height < at.Width * at.Height) before++;
      here.Insert(before, child);
    }
    List<object> first = null;
    foreach (AutomationElement next in here) {
      // What is scrolled out of view reaches past the part it scrolls in.
      Rect seen = view;
      seen.Intersect(next.Cached.BoundingRectangle);
      if (seen.IsEmpty) continue;
      Dictionary<string, object> part = Said(seen);
      string name = next.Cached.IsPassword ? "Password" : next.Cached.Name;
      ControlType kind = next.Cached.ControlType;
      part["name"] = name;
      if (IsTable(next, kind)) part["table"] = true;
      if (String.IsNullOrEmpty(name) && kind == ControlType.DataItem) part["empty"] = true;
      List<object> way = new List<object>();
      way.Add(part);
      bool found = !String.IsNullOrEmpty(name) || kind == ControlType.Edit || part.ContainsKey("empty");
      try { found |= Down(next, seen, spot, asks, time, way, step + 1); } catch (Exception) { }
      if (found) { chain.AddRange(way); return true; }
      if (first == null) first = way;
    }
    if (first != null) chain.AddRange(first);
    return false;
  }

  static object Under(double x, double y) {
    Point spot = new Point(x, y);
    Window window = Windows().Find(delegate(Window each) { return each.At.Contains(spot); });
    if (window == null) return null;
    List<object> chain = new List<object>();
    // Asked first: what is looked at before the page is there stays without it.
    bool soon = Soon(window);
    Stopwatch time = Stopwatch.StartNew();
    try {
      CacheRequest asks = Asks(false);
      Down(AutomationElement.FromHandle(window.Handle), window.At, spot, asks, time, chain, 0);
      chain.Reverse();
    } catch (Exception) { }
    Dictionary<string, object> found = new Dictionary<string, object>();
    found["window"] = Said(window); found["chain"] = chain;
    if (soon) found["soon"] = true;
    return found;
  }

  static void Add(List<object> pieces, Rect at, string words, bool secret) {
    Dictionary<string, object> piece = Said(at);
    piece["words"] = secret ? "" : words;
    if (secret) piece["secret"] = true;
    pieces.Add(piece);
  }

  /** What is scrolled into view in a text, line by line: the rest was not pointed at. */
  static bool Lines(AutomationElement element, List<object> pieces, Stopwatch time) {
    object got;
    if (!element.TryGetCurrentPattern(TextPattern.Pattern, out got)) return false;
    bool any = false;
    foreach (TextPatternRange seen in ((TextPattern)got).GetVisibleRanges()) {
      TextPatternRange line = seen.Clone();
      line.ExpandToEnclosingUnit(TextUnit.Line);
      for (int count = 0; count < 300 && time.ElapsedMilliseconds < 1800; count++) {
        Rect at = Rect.Empty;
        foreach (Rect part in line.GetBoundingRectangles()) at.Union(part);
        string words = line.GetText(4000);
        if (Usable(at) && !string.IsNullOrWhiteSpace(words)) { Add(pieces, at, words.TrimEnd(), false); any = true; }
        if (line.Move(TextUnit.Line, 1) == 0 || line.CompareEndpoints(TextPatternRangeEndpoint.Start, seen, TextPatternRangeEndpoint.End) >= 0) break;
      }
    }
    return any;
  }

  static List<object> Pieces(Window window, Rect area, Stopwatch time) {
    List<object> pieces = new List<object>();
    CacheRequest asks = Asks(true);
    Queue<AutomationElement> queue = new Queue<AutomationElement>();
    try { queue.Enqueue(AutomationElement.FromHandle(window.Handle)); } catch (Exception) { return pieces; }
    bool top = true;
    while (queue.Count > 0 && pieces.Count < 3000 && time.ElapsedMilliseconds < 1800) {
      AutomationElement element = queue.Dequeue();
      try {
        if (top) { top = false; foreach (AutomationElement child in Inside(element, asks)) queue.Enqueue(child); continue; }
        Rect at = element.Cached.BoundingRectangle;
        if (Usable(at) && !at.IntersectsWith(area)) continue;
        if (element.Cached.IsOffscreen) continue;
        ControlType kind = element.Cached.ControlType;
        if (element.Cached.IsPassword) { if (Usable(at)) Add(pieces, at, "", true); continue; }
        if (kind == ControlType.Edit && Lines(element, pieces, time)) continue;
        if (kind == ControlType.Text) { if (Usable(at)) Add(pieces, at, element.Cached.Name, false); continue; }
        if (kind == ControlType.ScrollBar) continue;
        AutomationElementCollection inside = Inside(element, asks);
        // A text that is long enough to scroll has its scroll bars inside it, and nothing else.
        bool onlyBars = true;
        foreach (AutomationElement child in inside) if (child.Cached.ControlType != ControlType.ScrollBar) { onlyBars = false; break; }
        if (kind == ControlType.Document && onlyBars && Lines(element, pieces, time)) continue;
        if (inside.Count > 0) { foreach (AutomationElement child in inside) queue.Enqueue(child); continue; }
        if (!Usable(at) || kind == ControlType.Image) continue;
        // A cell is named after its place; what stands in it is its value.
        object got;
        string words = element.TryGetCurrentPattern(ValuePattern.Pattern, out got) ? ((ValuePattern)got).Current.Value : element.Cached.Name;
        if (!string.IsNullOrWhiteSpace(words)) Add(pieces, at, words, false);
      } catch (Exception) { }
    }
    return pieces;
  }

  static List<object> Read(Rect area, long picked, bool all) {
    Stopwatch time = Stopwatch.StartNew();
    List<object> seen = new List<object>();
    List<Rect> before = new List<Rect>();
    foreach (Window window in Windows()) {
      if (!window.At.IntersectsWith(area)) continue;
      Rect here = Rect.Intersect(window.At, area);
      // A browser wholly behind another window describes nothing, and nothing of it is taken.
      bool behind = before.Exists(delegate(Rect each) { return each.Contains(here); });
      before.Add(window.At);
      bool isPicked = window.Handle.ToInt64() == picked;
      Dictionary<string, object> said = Said(window);
      if ((all || isPicked) && !behind && Soon(window)) said["soon"] = true;
      said["pieces"] = all || isPicked ? Pieces(window, area, time) : new List<object>();
      seen.Add(said);
      if (isPicked && !all) break;
    }
    return seen;
  }

  static double Number(object value) { return Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture); }

  public static string Answer(string line) {
    Dictionary<string, object> asked = Json.Deserialize<Dictionary<string, object>>(line);
    object told = null;
    try {
      if ((string)asked["do"] == "under") told = Under(Number(asked["x"]), Number(asked["y"]));
      else if ((string)asked["do"] == "read") {
        Dictionary<string, object> area = (Dictionary<string, object>)asked["area"];
        object window = asked["window"];
        told = Read(new Rect(Number(area["x"]), Number(area["y"]), Number(area["width"]), Number(area["height"])), window == null ? 0 : Convert.ToInt64(window), window == null);
      }
    } catch (Exception) { }
    return Tell(asked["n"], told);
  }

  public static string Tell(object n, object told) {
    Dictionary<string, object> answer = new Dictionary<string, object>();
    answer["n"] = n; answer["is"] = told;
    return Json.Serialize(answer);
  }

  public static Dictionary<string, object> Line(double x, double y, double width, double height, string words) {
    Dictionary<string, object> line = Said(new Rect(x, y, width, height));
    line["words"] = words;
    return line;
  }
}
`;

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition $seer -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
[Sight]::Start(__APP__)

$wait = $null
function Wait-For($asked, $kind) {
  $task = $wait.MakeGenericMethod($kind).Invoke($null, @($asked))
  if (-not $task.Wait(9000)) { throw 'late' }
  $task.Result
}
function Read-Picture($png) {
  if (-not $wait) {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $script:wait = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${"`"}1' } | Select-Object -First 1
    [void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
    [void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
    [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    [void][Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
  }
  $reader = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $reader) { return $null }
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $into = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForWrite($stream)
  $bytes = [Convert]::FromBase64String($png)
  $into.Write($bytes, 0, $bytes.Length)
  $into.Flush()
  $stream.Seek(0)
  $picture = Wait-For ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $drawn = Wait-For ($picture.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $read = Wait-For ($reader.RecognizeAsync($drawn)) ([Windows.Media.Ocr.OcrResult])
  $lines = New-Object 'System.Collections.Generic.List[object]'
  foreach ($line in $read.Lines) {
    # Each word by itself: a table's columns come in one line.
    foreach ($word in $line.Words) {
      $box = $word.BoundingRect
      $lines.Add([Sight]::Line($box.X / $drawn.PixelWidth, $box.Y / $drawn.PixelHeight, $box.Width / $drawn.PixelWidth, $box.Height / $drawn.PixelHeight, $word.Text))
    }
  }
  return , $lines
}

# What PowerShell itself wrote stands in a line of its own. The first question comes once this line is out (sight.ts).
[Console]::Out.WriteLine()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line) { continue }
  if ($line -match '^\{"n":(\d+),"do":"words","png":"([A-Za-z0-9+/=]+)"\}$') {
    $n = [int]$Matches[1]
    $told = $null
    try { $told = Read-Picture $Matches[2] } catch { }
    [Console]::Out.WriteLine([Sight]::Tell($n, $told))
  } else { [Console]::Out.WriteLine([Sight]::Answer($line)) }
  [Console]::Out.Flush()
}
`;

/** The whole script, for the app that asks: `app` is its process. One block, so that it is read to its end before any of it runs; PowerShell then takes a line or two more for itself, which are empty. */
export const windowsSight = (app: number): string => `& {\n$seer = @'\n${SEER.trim()}\n'@\n${SCRIPT.replace("__APP__", String(app))}}\n\n\n\n`;
