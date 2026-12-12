const { EmbedBuilder } = require('discord.js')
const fs = require('fs')
const path = require('path')

function collectSlashCommands(dir, out = []) {
	if (!fs.existsSync(dir)) return out
	const entries = fs.readdirSync(dir, { withFileTypes: true })
	for (const entry of entries) {
		const fullPath = path.join(dir, entry.name)
		if (entry.isDirectory()) {
			collectSlashCommands(fullPath, out)
		} else if (entry.isFile() && entry.name.endsWith('.js')) {
			const cmd = require(fullPath)
			if (cmd?.data?.name) out.push(cmd)
		}
	}
	return out
}

const run = async ({ client, interaction }) => {
	const cmds = collectSlashCommands(path.join(__dirname, '..'), [])
	let HelpCMD = 'Danh sách slash command:\n\n'
	for (const cmd of cmds) {
		const data = cmd.data.toJSON()
		const name = data.name
		const desc = data.description ?? cmd.description ?? ''
		HelpCMD += `🔶 /${name}: ${desc}\n\n`
	}

	const helpEmbed = new EmbedBuilder()
		.setColor('#faa152')
		.setTitle('Hướng dẫn')
		.setURL('https://rageoffire.itch.io/crystalgem')
		.setAuthor({ name: client.user.username, iconURL:  client.user.displayAvatarURL(), url: 'https://rageoffire.itch.io/crystalgem' })
		.setDescription(HelpCMD)
		.setThumbnail(client.user.displayAvatarURL())
		.setTimestamp()
		.setFooter({ text: `Được đề xuất bởi ${interaction.user.tag}`, iconURL: interaction.user.displayAvatarURL() });
	interaction.reply({ embeds: [helpEmbed] }).catch((err) => {console.log(err)});
}


module.exports = {
	name: "help",
	category: "info",
	description: 'Xem hướng dẫn',
	permissions: [],
	devOnly: false, run
}