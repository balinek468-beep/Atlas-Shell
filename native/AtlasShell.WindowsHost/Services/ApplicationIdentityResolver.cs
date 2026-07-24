using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace AtlasShell.WindowsHost.Services;

internal static partial class ApplicationIdentityResolver
{
    public static string Resolve(
        string? appUserModelId,
        string? executablePath,
        string? launchPath,
        string displayName,
        string? arguments = null)
    {
        var executable = NormalizePath(executablePath);
        var family = ResolveKnownFamily(executable, displayName, arguments);
        if (family is not null) return $"family:{family}";
        if (!string.IsNullOrWhiteSpace(appUserModelId))
            return $"aumid:{appUserModelId.Trim().ToLowerInvariant()}";
        if (executable is not null) return $"path:{executable.ToLowerInvariant()}";

        var launch = NormalizePath(launchPath);
        if (launch is not null) return $"launch:{launch.ToLowerInvariant()}";

        var normalizedName = SlugExpression().Replace(displayName.Trim().ToLowerInvariant(), "-").Trim('-');
        if (!string.IsNullOrWhiteSpace(normalizedName)) return $"name:{normalizedName}";
        return $"unknown:{ShortHash(displayName)}";
    }

    public static string? NormalizePath(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        try
        {
            var expanded = Environment.ExpandEnvironmentVariables(value.Trim().Trim('"'));
            return Path.IsPathFullyQualified(expanded) ? Path.GetFullPath(expanded) : null;
        }
        catch
        {
            return null;
        }
    }

    private static string? ResolveKnownFamily(string? executablePath, string displayName, string? arguments)
    {
        var searchable = $"{executablePath} {displayName} {arguments}".ToLowerInvariant();
        var fileName = executablePath is null ? string.Empty : Path.GetFileName(executablePath).ToLowerInvariant();
        if (displayName.Contains("Discord Canary", StringComparison.OrdinalIgnoreCase)) return "discord-canary";
        if (string.Equals(displayName.Trim(), "Discord", StringComparison.OrdinalIgnoreCase)) return "discord";
        if (displayName.Contains("Opera GX", StringComparison.OrdinalIgnoreCase)) return "opera-gx";
        if (displayName.Contains("Opera Air", StringComparison.OrdinalIgnoreCase)) return "opera-air";
        if (displayName.Contains("Visual Studio Code Insiders", StringComparison.OrdinalIgnoreCase)) return "visual-studio-code-insiders";
        if (string.Equals(displayName.Trim(), "Visual Studio Code", StringComparison.OrdinalIgnoreCase)) return "visual-studio-code";
        if (searchable.Contains("discord canary") && fileName is "discordcanary.exe" or "update.exe") return "discord-canary";
        if (searchable.Contains("discord") && fileName is "discord.exe" or "update.exe") return "discord";
        if (searchable.Contains("opera gx") && fileName is "opera.exe" or "launcher.exe") return "opera-gx";
        if (searchable.Contains("opera air") && fileName is "opera.exe" or "launcher.exe") return "opera-air";
        if (searchable.Contains("opera") && fileName is "opera.exe" or "launcher.exe") return "opera";
        if ((searchable.Contains("visual studio code insiders") || fileName == "code-insiders.exe") && !searchable.Contains("visual studio installer")) return "visual-studio-code-insiders";
        if ((searchable.Contains("visual studio code") || fileName == "code.exe") && !searchable.Contains("visual studio installer")) return "visual-studio-code";
        if (searchable.Contains("spotify") && fileName is "spotify.exe" or "update.exe") return "spotify";
        if (searchable.Contains("steam") && fileName is "steam.exe" or "steamwebhelper.exe") return "steam";
        return null;
    }

    private static string ShortHash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant()[..16];

    [GeneratedRegex("[^a-z0-9]+", RegexOptions.CultureInvariant)]
    private static partial Regex SlugExpression();
}
